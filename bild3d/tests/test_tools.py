"""Werkzeuge `image_to_3d` und `image_to_3d_status`: P1 (sofort + Zustände + Neustart), P2 (Pfad und Bild), P6 (ohne Backend),
fremde Aufträge, P6a (Sichtbarkeit und `admin_only` über den echten Aufrufweg des Kerns: Bereichs-Schalter, Dispatcher)."""
from __future__ import annotations

import asyncio
import dataclasses
import importlib
import os
import socket
import time
import uuid
from pathlib import Path

import pytest

from backend import backends, engine, store, tools
from backend.fake_backend import FakeBackend
from hydrahive.access import capabilities
from hydrahive.agents import area_state
from hydrahive.agents.effective_tools import effective_tool_names
from hydrahive.api.middleware import users
from hydrahive.db import messages as messages_db
from hydrahive.db import sessions as sessions_db
from hydrahive.modules import registry as module_registry
from hydrahive.modules.context import ModuleContext
from hydrahive.modules.manifest import ModuleManifest
from hydrahive.runner.dispatcher import execute_tool
from hydrahive.tools import REGISTRY, ToolContext, register_module_tools

MODULE_DIR = Path(__file__).resolve().parents[1]
ALL3 = sorted(["image_to_3d", "image_to_3d_status", "print_colors", "print_prepare", "print_prepare_status",
               "web3d_vendor"])                                               # bild3d.agents (admin_only)
PRINTER5 = ["printer_camera", "printer_list", "printer_precheck", "printer_status", "printer_upload"]  # bild3d.printer
ALL_WITH_PRINTER = sorted(ALL3 + PRINTER5)                                    # + Drucker (S4a, D2)


def run(coro):
    return asyncio.run(coro)


# --- Fixtures --------------------------------------------------------------------------------------------------------

@pytest.fixture(autouse=True)
def _catalog(monkeypatch):
    """Freigaben-Katalog mit den Funktionen aus dem echten Manifest des Moduls (`bild3d.agents` = admin_only)."""
    catalog = capabilities.Catalog.with_core()
    catalog.register_module(ModuleManifest.load(MODULE_DIR / "manifest.json"))
    monkeypatch.setattr(capabilities, "CATALOG", catalog)


@pytest.fixture
def registered():
    """`register(ctx)` wie beim Laden des Moduls; die Werkzeuge kommen mit `module_id` in die Werkzeug-Tabelle (wie im Kern)."""
    from backend import register

    ctx = ModuleContext("bild3d")
    register(ctx)
    register_module_tools([dataclasses.replace(t, module_id="bild3d") for t in ctx.tools])
    yield ctx
    register_module_tools([])


@pytest.fixture
def area_module(monkeypatch):
    """Meldet das Modul samt Manifest (agent_areas) beim Modul-Verzeichnis an, ohne es echt zu laden."""
    manifest = ModuleManifest.load(MODULE_DIR / "manifest.json")
    monkeypatch.setitem(module_registry.REGISTRY, "bild3d", module_registry.LoadedModule(
        name="bild3d", manifest=manifest, path=Path("/nonexistent"), loaded=True))


def _user(role: str) -> str:
    name = f"b3d-{role}-{uuid.uuid4().hex[:8]}"
    users.create(name, "testpass123", role)
    return name


@pytest.fixture
def admin() -> str:
    return _user("admin")


@pytest.fixture
def admin2() -> str:
    return _user("admin")


@pytest.fixture
def normal() -> str:
    return _user("user")


@pytest.fixture
def workspace2():
    from PIL import Image

    from conftest import TEST_ROOT, remove_test_tree

    root = TEST_ROOT / "workspaces" / uuid.uuid4().hex
    root.mkdir(parents=True)
    Image.new("RGB", (16, 16), (30, 30, 200)).save(root / "bild.png")
    yield root
    remove_test_tree(root)


@pytest.fixture
def fake():
    backend = FakeBackend(steps=2)
    backends.set_backend(backend)
    return backend


def ctx_for(user: str, workspace: Path) -> ToolContext:
    return ToolContext(session_id="s-test", agent_id="a-test", user_id=user, workspace=workspace)


def create(user: str, workspace: Path, **args):
    args.setdefault("image", "bild.png")
    return run(tools.IMAGE_TO_3D.execute(args, ctx_for(user, workspace)))


def status(user: str, workspace: Path, **args):
    return run(tools.IMAGE_TO_3D_STATUS.execute(args, ctx_for(user, workspace)))


def job_count(user: str, workspace: Path) -> int:
    return len(status(user, workspace).output["jobs"])


def ticks(n: int) -> None:
    for _ in range(n):
        run(engine.tick())


# --- Registrierung ----------------------------------------------------------------------------------------------------

def test_register_meldet_alle_werkzeuge_und_sie_passen_zum_manifest(registered):
    assert sorted(t.name for t in registered.tools) == ALL_WITH_PRINTER     # S4a: + Drucker-Werkzeuge
    manifest = ModuleManifest.load(MODULE_DIR / "manifest.json")
    capability = next(c for c in manifest.capabilities if c.id == "bild3d.agents")
    assert sorted(capability.tools) == ALL3
    printer_capability = next(c for c in manifest.capabilities if c.id == "bild3d.printer")
    assert sorted(printer_capability.tools) == PRINTER5
    assert sorted(manifest.agent_areas[0]["tools"]) == ALL3
    assert REGISTRY["image_to_3d"].module_id == "bild3d" and REGISTRY["image_to_3d_status"].module_id == "bild3d"
    assert REGISTRY["web3d_vendor"].module_id == "bild3d" and REGISTRY["print_colors"].module_id == "bild3d"
    assert REGISTRY["print_prepare"].module_id == "bild3d"
    assert registered.migrations_rel == "migrations"
    assert [j.name for j in registered.jobs] == ["tick", "printer_poll", "printprep_tick"]


# --- P1: sofortige Antwort, Zustände, Neustart ------------------------------------------------------------------------

def test_p1_antwort_sofort_mit_auftrags_id_und_zustand_queued(workspace, admin, fake):
    started = time.monotonic()
    result = create(admin, workspace)
    assert time.monotonic() - started < 2.0
    assert result.success, result.error
    job_id = result.output["job_id"]
    assert job_id and result.output["state"] == "queued"
    assert fake.polls == 0 and fake.submitted == []                      # nichts gerechnet, nur angelegt
    row = store.get(job_id)
    assert row["state"] == "queued" and row["max_triangles"] == 20000 and row["height_m"] == 1.0
    assert row["quality"] == "fast" and row["image"] == "bild.png" and row["name"] == "bild"


def test_p1_status_zeigt_die_zustaende_bis_fertig_mit_ergebnispfaden(workspace, admin, fake):
    job_id = create(admin, workspace).output["job_id"]
    assert status(admin, workspace, job_id=job_id).output["state"] == "queued"
    ticks(1)
    running = status(admin, workspace, job_id=job_id).output
    assert running["state"] == "running" and running["state_text"] == "wird berechnet"
    ticks(1)
    mid = status(admin, workspace, job_id=job_id).output
    assert mid["state"] == "running" and 0 < mid["progress"] < 1
    ticks(1)
    done = status(admin, workspace, job_id=job_id).output
    assert done["state"] == "done" and done["progress"] == 1.0
    assert done["result"] == {"glb": "models/bild.glb", "json": "models/bild.json"}
    assert (workspace / "models" / "bild.glb").is_file()


def test_p1_status_zeigt_fehler_eines_gescheiterten_auftrags(workspace, admin):
    backends.set_backend(FakeBackend(steps=1, fail_code="boom"))
    job_id = create(admin, workspace).output["job_id"]
    ticks(2)
    out = status(admin, workspace, job_id=job_id).output
    assert out["state"] == "failed" and out["error"]["code"] == "bild3d_backend_error"
    assert "Fehler" in out["error"]["text"]


def test_p1_auftrag_ueberlebt_einen_neustart(workspace, admin):
    fake = FakeBackend(steps=3)
    backends.set_backend(fake)
    job_id = create(admin, workspace).output["job_id"]
    ticks(2)
    assert status(admin, workspace, job_id=job_id).output["state"] == "running"
    importlib.reload(engine)                                             # „Neustart“: nichts mehr im Speicher
    still = status(admin, workspace, job_id=job_id).output
    assert still["state"] == "running" and still["job_id"] == job_id
    ticks(2)
    assert status(admin, workspace, job_id=job_id).output["state"] == "done"
    assert len(fake.submitted) == 1                                      # nicht neu abgegeben


def test_p1_gegenprobe_ohne_zeile_in_der_db_waere_der_auftrag_weg(workspace, admin, fake):
    """Der Zustand liegt allein in der DB: Fehlt die Zeile, gibt es den Auftrag nicht mehr (die Probe oben ist also echt)."""
    from hydrahive.db.connection import db

    job_id = create(admin, workspace).output["job_id"]
    with db() as conn:
        conn.execute("DELETE FROM module_bild3d_jobs WHERE id = ?", (job_id,))
    gone = status(admin, workspace, job_id=job_id)
    assert not gone.success and gone.metadata["code"] == "bild3d_job_not_found"


def test_status_ohne_id_liefert_die_liste_der_eigenen_auftraege(workspace, admin, fake):
    first = create(admin, workspace).output["job_id"]
    second = create(admin, workspace).output["job_id"]
    out = status(admin, workspace).output
    assert out["count"] == 2 and {j["job_id"] for j in out["jobs"]} == {first, second}
    assert all("state" in j and "progress" in j for j in out["jobs"])


def test_eingaben_optionen_werden_uebernommen(workspace, admin, fake):
    from PIL import Image

    Image.new("RGB", (8, 8), (1, 2, 3)).save(workspace / "hinten.png")
    result = create(admin, workspace, prompt=" ein Rentier ", views=["hinten.png"], max_triangles=5000, height_m=2.5,
                    quality="good")
    assert result.success, result.error
    row = store.get(result.output["job_id"])
    assert row["prompt"] == "ein Rentier" and row["views"] == '["hinten.png"]'
    assert row["max_triangles"] == 5000 and row["height_m"] == 2.5 and row["quality"] == "good"


@pytest.mark.parametrize("args", [
    {"max_triangles": 999}, {"max_triangles": 100001}, {"max_triangles": "viel"}, {"max_triangles": True},
    {"height_m": 0}, {"height_m": -1}, {"height_m": "hoch"}, {"quality": "ultra"}, {"views": "hinten.png"},
    {"views": ["a.png", "b.png", "c.png", "d.png"]}, {"prompt": "x" * 2001}, {"prompt": 5},
])
def test_ungueltige_eingaben_werden_abgelehnt_und_legen_nichts_an(workspace, admin, fake, args):
    result = create(admin, workspace, **args)
    assert not result.success and result.metadata["code"] == "bild3d_bad_input"
    assert job_count(admin, workspace) == 0


def test_bild_fehlt_ist_bad_input(workspace, admin, fake):
    result = run(tools.IMAGE_TO_3D.execute({}, ctx_for(admin, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_bad_input"


def test_zu_viele_wartende_auftraege_je_nutzer(workspace, admin, fake):
    for _ in range(tools.MAX_ACTIVE_PER_USER):
        assert create(admin, workspace).success
    result = create(admin, workspace)
    assert not result.success and result.metadata["code"] == "bild3d_queue_full"


# --- Abbruch ----------------------------------------------------------------------------------------------------------

def test_abbruch_eines_wartenden_auftrags(workspace, admin, fake):
    job_id = create(admin, workspace).output["job_id"]
    out = status(admin, workspace, job_id=job_id, action="cancel")
    assert out.success and out.output["state"] == "cancelled"
    assert store.get(job_id)["state"] == "cancelled"
    ticks(2)
    assert fake.submitted == []                                          # wurde nie gestartet


def test_abbruch_eines_laufenden_auftrags_meldet_das_dem_backend(workspace, admin, fake):
    job_id = create(admin, workspace).output["job_id"]
    ticks(2)
    assert store.get(job_id)["state"] == "running"
    assert status(admin, workspace, job_id=job_id, action="cancel").output["state"] == "cancelled"
    ticks(2)
    assert fake.cancelled == ["fake-1"]
    assert status(admin, workspace, job_id=job_id).output["state"] == "cancelled"   # bleibt abgebrochen, kein Ergebnis
    assert not (workspace / "models").exists()


def test_abbruch_eines_beendeten_auftrags_geht_nicht(workspace, admin, fake):
    job_id = create(admin, workspace).output["job_id"]
    ticks(3)
    assert status(admin, workspace, job_id=job_id).output["state"] == "done"
    result = status(admin, workspace, job_id=job_id, action="cancel")
    assert not result.success and result.metadata["code"] == "bild3d_cannot_cancel"


def test_abbruch_ohne_id_und_unbekannte_aktion(workspace, admin, fake):
    assert status(admin, workspace, action="cancel").metadata["code"] == "bild3d_bad_input"
    assert status(admin, workspace, action="delete").metadata["code"] == "bild3d_bad_input"


# --- Fremde Aufträge --------------------------------------------------------------------------------------------------

def test_fremder_nutzer_sieht_und_bricht_fremde_auftraege_nicht_ab(workspace, workspace2, admin, admin2, fake):
    job_id = create(admin, workspace).output["job_id"]
    seen = status(admin2, workspace2, job_id=job_id)
    assert not seen.success and seen.metadata["code"] == "bild3d_job_not_found"
    assert status(admin2, workspace2).output == {"jobs": [], "count": 0}
    cancelled = status(admin2, workspace2, job_id=job_id, action="cancel")
    assert not cancelled.success and cancelled.metadata["code"] == "bild3d_job_not_found"
    assert store.get(job_id)["state"] == "queued"                        # unberührt


def test_gleicher_workspace_anderer_nutzer_und_gleicher_nutzer_anderer_workspace_sehen_nichts(
        workspace, workspace2, admin, admin2, fake):
    job_id = create(admin, workspace).output["job_id"]
    assert status(admin2, workspace, job_id=job_id).metadata["code"] == "bild3d_job_not_found"
    assert status(admin, workspace2, job_id=job_id).metadata["code"] == "bild3d_job_not_found"
    assert status(admin2, workspace).output["count"] == 0 and status(admin, workspace2).output["count"] == 0
    assert status(admin, workspace, job_id=job_id).success


def test_unbekannte_id_und_fremde_id_antworten_gleich(workspace, workspace2, admin, admin2, fake):
    job_id = create(admin, workspace).output["job_id"]
    foreign = status(admin2, workspace2, job_id=job_id)
    unknown = status(admin2, workspace2, job_id=str(uuid.uuid4()))
    assert foreign.error == unknown.error                                # kein Hinweis, ob es den Auftrag gibt


def test_auftrag_wird_an_nutzer_und_workspace_gebunden(workspace, admin, fake):
    job_id = create(admin, workspace).output["job_id"]
    row = store.get(job_id)
    assert row["username"] == admin and row["workspace"] == str(workspace.resolve())
    assert row["user_id"] == users.get_by_username(admin)["user_id"]


# --- P2: Pfad und Bild --------------------------------------------------------------------------------------------------

def assert_rejected(result, code: str, user: str, workspace: Path) -> None:
    assert not result.success and result.metadata["code"] == code, result
    assert job_count(user, workspace) == 0                               # nichts angelegt


def test_p2_pfad_ausserhalb_des_workspace_absolut(workspace, workspace2, admin, fake):
    assert_rejected(create(admin, workspace, image="/etc/passwd"), "bild3d_bad_path", admin, workspace)
    other = str(workspace2 / "bild.png")                                 # echte Bilddatei, aber im fremden Workspace
    assert_rejected(create(admin, workspace, image=other), "bild3d_bad_path", admin, workspace)


def test_p2_pfad_mit_punkt_punkt(workspace, admin, fake):
    (workspace / "unter").mkdir()
    for path in ("../bild.png", "../../etc/passwd", "unter/../bild.png", "unter/.."):
        result = create(admin, workspace, image=path)
        assert not result.success and result.metadata["code"] == "bild3d_bad_path", path
    assert job_count(admin, workspace) == 0


def test_p2_symlink_auf_datei(workspace, workspace2, admin, fake):
    os.symlink(workspace / "bild.png", workspace / "link-im-workspace.png")        # Ziel liegt im Workspace
    os.symlink(workspace2 / "bild.png", workspace / "link-nach-aussen.png")        # Ziel liegt außerhalb
    assert_rejected(create(admin, workspace, image="link-im-workspace.png"), "bild3d_bad_path", admin, workspace)
    assert_rejected(create(admin, workspace, image="link-nach-aussen.png"), "bild3d_bad_path", admin, workspace)


def test_p2_symlink_auf_ordner(workspace, workspace2, admin, fake):
    (workspace / "echt").mkdir()
    (workspace / "echt" / "bild.png").write_bytes((workspace / "bild.png").read_bytes())
    os.symlink(workspace / "echt", workspace / "ordner-link")                      # Link auf Ordner im Workspace
    os.symlink(workspace2, workspace / "fremd-link")                               # Link auf Ordner außerhalb
    assert_rejected(create(admin, workspace, image="ordner-link/bild.png"), "bild3d_bad_path", admin, workspace)
    assert_rejected(create(admin, workspace, image="fremd-link/bild.png"), "bild3d_bad_path", admin, workspace)
    assert_rejected(create(admin, workspace, image="ordner-link"), "bild3d_bad_path", admin, workspace)


def test_p2_ordner_und_fehlende_datei_sind_kein_bild(workspace, admin, fake):
    (workspace / "ordner").mkdir()
    assert_rejected(create(admin, workspace, image="ordner"), "bild3d_bad_path", admin, workspace)
    assert_rejected(create(admin, workspace, image="gibt-es-nicht.png"), "bild3d_bad_path", admin, workspace)


def test_p2_zu_grosses_bild(workspace, admin, fake):
    big = workspace / "gross.png"
    with open(big, "wb") as handle:
        handle.write(b"\x89PNG\r\n\x1a\n")
        handle.truncate(21 * 1024 * 1024)                                          # dünn besetzt, 21 MB > 20 MB
    assert_rejected(create(admin, workspace, image="gross.png"), "bild3d_bad_image", admin, workspace)


def test_p2_zu_viele_pixel(workspace, admin, fake):
    from PIL import Image

    Image.new("L", (8193, 2), 0).save(workspace / "breit.png")
    assert_rejected(create(admin, workspace, image="breit.png"), "bild3d_bad_image", admin, workspace)


def test_p2_falsches_format(workspace, admin, fake):
    from PIL import Image

    (workspace / "text.png").write_text("das ist kein Bild")
    Image.new("RGB", (8, 8)).save(workspace / "bild.gif")
    (workspace / "kopf.png").write_bytes(b"\x89PNG\r\n\x1a\n" + b"kaputt")                 # richtiger Kopf, kaputter Inhalt
    assert_rejected(create(admin, workspace, image="text.png"), "bild3d_bad_image", admin, workspace)
    assert_rejected(create(admin, workspace, image="bild.gif"), "bild3d_bad_image", admin, workspace)
    assert_rejected(create(admin, workspace, image="kopf.png"), "bild3d_bad_image", admin, workspace)


def test_p2_auch_die_weiteren_ansichten_werden_geprueft(workspace, admin, fake):
    result = create(admin, workspace, views=["../bild.png"])
    assert not result.success and result.metadata["code"] == "bild3d_bad_path"
    assert job_count(admin, workspace) == 0


def test_p2_gueltiges_bild_wird_genommen_auch_als_absoluter_pfad_im_workspace(workspace, admin, fake):
    result = create(admin, workspace, image=str(workspace / "bild.png"))
    assert result.success, result.error
    assert store.get(result.output["job_id"])["image"] == "bild.png"               # gespeichert relativ zum Workspace


def test_p2_fehlertext_nennt_keinen_pfad_ausserhalb(workspace, admin, fake):
    result = create(admin, workspace, image="/etc/passwd")
    assert "/etc/passwd" not in (result.error or "") and "Pfad" in (result.error or "")


# --- P6: ohne Backend, kein Netzaufruf ----------------------------------------------------------------------------------

@pytest.fixture
def no_network(monkeypatch):
    """Jeder Versuch, ein Netz zu benutzen, wird gezählt und scheitert."""
    calls: list[str] = []

    def blocked(name):
        def inner(*args, **kwargs):
            calls.append(name)
            raise AssertionError(f"Netzaufruf {name} in einem Test ohne Netz")
        return inner

    for attr in ("connect", "connect_ex"):
        monkeypatch.setattr(socket.socket, attr, blocked(f"socket.{attr}"))
    monkeypatch.setattr(socket, "create_connection", blocked("create_connection"))
    monkeypatch.setattr(socket, "getaddrinfo", blocked("getaddrinfo"))
    return calls


def test_p6_ohne_backend_sofort_fehler_no_backend_und_kein_netzaufruf(workspace, admin, no_network):
    assert backends.current() is None
    started = time.monotonic()
    result = create(admin, workspace)
    assert time.monotonic() - started < 2.0
    assert not result.success and result.metadata["code"] == "bild3d_no_backend"
    assert result.error.startswith("bild3d_no_backend:") and "Backend" in result.error and "Cloud" in result.error
    assert no_network == []
    assert job_count(admin, workspace) == 0                                        # nichts angelegt, nichts wartet ewig


def test_p6_no_backend_kommt_vor_der_bildpruefung_und_ohne_dateizugriff(workspace, admin, no_network):
    result = create(admin, workspace, image="/etc/passwd")
    assert result.metadata["code"] == "bild3d_no_backend" and no_network == []


def test_p6_wartender_auftrag_ohne_backend_scheitert_im_tick_ohne_netz(workspace, admin, fake, no_network):
    job_id = create(admin, workspace).output["job_id"]
    backends.set_backend(None)                                                      # Backend ist inzwischen weg
    ticks(2)
    out = status(admin, workspace, job_id=job_id).output
    assert out["state"] == "failed" and out["error"]["code"] == "bild3d_no_backend"
    assert no_network == []


def test_p6_mit_backend_gibt_es_im_werkzeug_keinen_netzaufruf(workspace, admin, fake, no_network):
    assert create(admin, workspace).success and status(admin, workspace).success
    assert no_network == []


def test_p6_status_geht_auch_ohne_backend(workspace, admin, fake):
    job_id = create(admin, workspace).output["job_id"]
    backends.set_backend(None)
    assert status(admin, workspace, job_id=job_id).output["state"] == "queued"      # Lesen und Abbrechen brauchen kein Backend
    assert status(admin, workspace, job_id=job_id, action="cancel").output["state"] == "cancelled"


# --- P6a: Sichtbarkeit und admin_only am echten Aufrufweg ----------------------------------------------------------------

def test_p6a_manifest_deklariert_admin_only_und_bereich_standard_aus(registered, area_module):
    catalog = capabilities.catalog()
    assert catalog.get("bild3d.agents").default == "admin_only"
    assert catalog.capability_for_tool("image_to_3d", module_id="bild3d") == "bild3d.agents"
    assert catalog.capability_for_tool("image_to_3d_status", module_id="bild3d") == "bild3d.agents"
    from hydrahive.agents._area_registry import all_areas

    area = next(a for a in all_areas("de") if a["id"] == "mesh_workshop")
    assert area["source"] == "bild3d" and area["tools"] == ALL3
    state = next(s for s in area_state.area_states({"tools": []}) if s["id"] == "mesh_workshop")
    assert state["state"] == "off"                                                  # Standard: aus


def test_p6a_ohne_eingeschalteten_bereich_sind_die_werkzeuge_nicht_sichtbar(registered, area_module, admin):
    agent = {"tools": ["file_read"]}
    assert effective_tool_names(agent, username=admin, project=None) == ["file_read"]      # auch für Admins: Schalter aus
    state = next(s for s in area_state.area_states(agent) if s["id"] == "mesh_workshop")
    assert state["state"] == "off" and state["missing"] == ALL3


def test_p6a_mit_eingeschaltetem_bereich_sieht_der_admin_alle_werkzeuge(registered, area_module, admin):
    agent_tools = area_state.toggle(["file_read"], "mesh_workshop", True)
    assert agent_tools == ["file_read", *ALL3]
    assert effective_tool_names({"tools": agent_tools}, username=admin, project=None) == agent_tools
    assert next(s for s in area_state.area_states({"tools": agent_tools}) if s["id"] == "mesh_workshop")["state"] == "on"


def test_p6a_gegenprobe_nicht_admin_sieht_die_werkzeuge_auch_bei_eingeschaltetem_bereich_nicht(
        registered, area_module, normal):
    agent_tools = area_state.toggle(["file_read"], "mesh_workshop", True)
    assert effective_tool_names({"tools": agent_tools}, username=normal, project=None) == ["file_read"]


def _dispatch(name: str, args: dict, user: str, workspace: Path, allowed: list[str]):
    session = sessions_db.create(agent_id="a-bild3d", user_id=user, title="t")
    message = messages_db.append(session.id, "assistant", "hi")
    ctx = ToolContext(session_id=session.id, agent_id="a-bild3d", user_id=user, workspace=workspace)
    result, _record, _ms = run(execute_tool({"id": f"tu-{uuid.uuid4().hex[:6]}", "name": name, "input": args}, allowed,
                                            ctx, message.id))
    return result


def test_p6a_dispatcher_fuehrt_das_werkzeug_fuer_den_admin_aus(registered, workspace, admin, fake):
    result = _dispatch("image_to_3d", {"image": "bild.png"}, admin, workspace, ALL3)
    assert result.success, result.error
    assert store.get(result.output["job_id"])["state"] == "queued"
    listing = _dispatch("image_to_3d_status", {}, admin, workspace, ALL3)
    assert listing.success and listing.output["count"] == 1


def test_p6a_dispatcher_verweigert_dem_nicht_admin(registered, workspace, normal, fake):
    for name, args in (("image_to_3d", {"image": "bild.png"}), ("image_to_3d_status", {}), ("web3d_vendor", {"target": "x"})):
        result = _dispatch(name, args, normal, workspace, ALL3)
        assert not result.success and "Keine Freigabe" in (result.error or "") and "bild3d.agents" in result.error, name
    assert fake.submitted == [] and store.active() == []
    assert not (workspace / "x").exists()                                # web3d_vendor hat nichts geschrieben


def test_p6a_dispatcher_verweigert_ohne_werkzeug_in_der_erlaubnisliste(registered, workspace, admin, fake):
    result = _dispatch("image_to_3d", {"image": "bild.png"}, admin, workspace, ["file_read"])
    assert not result.success and "nicht erlaubt" in (result.error or "")
    assert store.active() == []


def test_p6a_zweite_schranke_im_werkzeug_selbst_fuer_nicht_admin(workspace, normal, fake):
    """Auch wenn ein Werkzeug auf einem anderen Weg als dem Dispatcher aufgerufen wird: Nicht-Admin bekommt Verweigerung."""
    for result in (create(normal, workspace), status(normal, workspace)):
        assert not result.success and result.metadata["code"] == "bild3d_forbidden"
    assert store.active() == []


def test_p6a_freigabe_fuer_einen_nutzer_macht_ihn_zulaessig(registered, workspace, normal, fake):
    """Till kann es später öffnen: eine direkte Freigabe auf `bild3d.agents` genügt (und wird danach wieder entfernt)."""
    from hydrahive.access import grants
    from hydrahive.db.connection import db

    user_id = users.get_by_username(normal)["user_id"]
    grants.grant("bild3d.agents", "user", user_id, "use", actor_id="test")
    try:
        assert _dispatch("image_to_3d", {"image": "bild.png"}, normal, workspace, ALL3).success
    finally:
        with db() as conn:
            conn.execute("DELETE FROM access_capability_grants WHERE capability = ? AND subject_id = ?",
                         ("bild3d.agents", user_id))
    assert not _dispatch("image_to_3d", {"image": "bild.png"}, normal, workspace, ALL3).success


def test_unbekannter_nutzer_wird_abgelehnt(workspace, fake):
    result = create("gibt-es-nicht", workspace)
    assert not result.success and result.metadata["code"] == "bild3d_user_unknown"


# --- web3d_vendor (P7 am Agenten-Werkzeug) ----------------------------------------------------------------------------

def vendor(user: str, workspace: Path, **args):
    return run(tools.WEB3D_VENDOR.execute(args, ctx_for(user, workspace)))


def test_p7_web3d_vendor_ueber_den_dispatcher_fuer_den_admin(registered, workspace, admin):
    import hashlib
    import json as _json

    result = _dispatch("web3d_vendor", {"target": "diorama"}, admin, workspace, ALL3)
    assert result.success, result.error
    out = result.output
    manifest = _json.loads((MODULE_DIR / "vendor" / "three" / "MANIFEST.json").read_text())
    assert sorted(f["path"] for f in out["files"]) == sorted(manifest["files"])         # genau die Liste, mit three.core.js
    assert "build/three.core.js" in {f["path"] for f in out["files"]} and out["count"] == len(manifest["files"])
    assert out["dir"] == "diorama/vendor/three" and out["total_bytes"] == sum(f["size"] for f in out["files"])
    for rel, digest in manifest["files"].items():                                        # Prüfsumme der Kopie im Workspace
        assert hashlib.sha256((workspace / "diorama" / "vendor" / "three" / rel).read_bytes()).hexdigest() == digest
    assert (workspace / "diorama" / "vendor" / "three" / "importmap.html").is_file()
    assert out["importmap"]["imports"]["three"] == "./vendor/three/build/three.module.js"


def test_p7_web3d_vendor_antwort_erklaert_das_laden_mit_meshopt(registered, workspace, admin):
    howto = _dispatch("web3d_vendor", {"target": "diorama"}, admin, workspace, ALL3).output["howto"]
    for needle in ("importmap", "GLTFLoader", "setMeshoptDecoder(MeshoptDecoder)", "EXT_meshopt_compression",
                   "meshopt_decoder.module.js", "diorama/vendor/three/importmap.html", "0.184.0"):
        assert needle in howto, needle


def test_p7_web3d_vendor_verweigert_dem_nicht_admin(registered, workspace, normal):
    result = _dispatch("web3d_vendor", {"target": "diorama"}, normal, workspace, ALL3)
    assert not result.success and "Keine Freigabe" in result.error and "bild3d.agents" in result.error
    assert not (workspace / "diorama").exists()


def test_p7_web3d_vendor_zweite_schranke_fuer_nicht_admin(workspace, normal):
    result = vendor(normal, workspace, target="diorama")
    assert not result.success and result.metadata["code"] == "bild3d_forbidden"
    assert not (workspace / "diorama").exists()


def test_p7_web3d_vendor_lehnt_pfad_ausbruch_ab(registered, workspace, workspace2, admin, tmp_path):
    (workspace / "echt").mkdir()
    os.symlink(workspace2, workspace / "fremd-link")
    os.symlink(workspace / "echt", workspace / "innen-link")
    for target in ("..", "../draussen", "a/../../draussen", "/etc", str(workspace2), "fremd-link", "innen-link/x", ""):
        result = _dispatch("web3d_vendor", {"target": target}, admin, workspace, ALL3)
        assert not result.success and result.error.startswith(("bild3d_bad_path:", "bild3d_bad_input:")), target
    assert not (workspace2 / "vendor").exists() and not list((workspace / "echt").iterdir())
    assert not (workspace.parent / "draussen").exists()


def test_p7_web3d_vendor_ohne_target_ist_bad_input(registered, workspace, admin):
    result = _dispatch("web3d_vendor", {}, admin, workspace, ALL3)
    assert not result.success and result.error.startswith("bild3d_bad_input:")
    assert vendor(admin, workspace, target=5).metadata["code"] == "bild3d_bad_input"


def test_p7_web3d_vendor_zweimal_aufrufen_geht(registered, workspace, admin):
    assert _dispatch("web3d_vendor", {"target": "a/b"}, admin, workspace, ALL3).success
    again = _dispatch("web3d_vendor", {"target": "a/b"}, admin, workspace, ALL3)
    assert again.success and again.output["dir"] == "a/b/vendor/three"


def test_p7_web3d_vendor_ohne_eingeschalteten_bereich_nicht_sichtbar(registered, area_module, admin):
    agent = {"tools": ["file_read"]}
    assert "web3d_vendor" not in effective_tool_names(agent, username=admin, project=None)
    on = area_state.toggle(["file_read"], "mesh_workshop", True)
    assert "web3d_vendor" in effective_tool_names({"tools": on}, username=admin, project=None)
