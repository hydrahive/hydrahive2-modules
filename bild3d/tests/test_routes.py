"""REST der 3D-Werkstatt (`backend/routes.py`): Zugriff, Liste, Modell-Download, Abbruch.

P2 über die Download-Route: Pfad-Ausbruch, `..` und Symlinks im Ergebnispfad werden abgelehnt (eigene Prüfung des Moduls).
Eigene Nutzer und Projekte je Test unter TEST_ROOT; der Router wird mit der echten Freigabe-Prüfung des Moduls eingehängt.
"""
from __future__ import annotations

import json
import os
import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import store
from conftest import TEST_ROOT, remove_test_tree
from hydrahive.access import capabilities
from hydrahive.api.middleware import users
from hydrahive.modules.manifest import ModuleManifest

MODULE_DIR = Path(__file__).resolve().parents[1]
PREFIX = "/api/modules/bild3d"
GLB = b"glTF" + b"\x02\x00\x00\x00" + b"\x00" * 24      # Inhalt egal: die Route liefert die Datei, sie prüft sie nicht


@pytest.fixture(scope="module", autouse=True)
def _mounted():
    from hydrahive.api import main
    from backend.printprep_routes import router as printprep_router
    from backend.routes import router

    main.app.include_router(router, prefix=PREFIX)
    main.app.include_router(printprep_router, prefix=PREFIX)
    yield


@pytest.fixture(autouse=True)
def _catalog(monkeypatch):
    catalog = capabilities.Catalog.with_core()
    catalog.register_module(ModuleManifest.load(MODULE_DIR / "manifest.json"))
    monkeypatch.setattr(capabilities, "CATALOG", catalog)


@pytest.fixture
def client(_db):
    from contextlib import asynccontextmanager

    from fastapi import FastAPI

    from hydrahive.api import main

    @asynccontextmanager
    async def minimal_lifespan(app: FastAPI):
        from hydrahive.settings import settings
        settings.ensure_dirs()
        yield

    original = main.app.router.lifespan_context
    main.app.router.lifespan_context = minimal_lifespan
    with TestClient(main.app) as c:
        yield c
    main.app.router.lifespan_context = original


def _user(role: str) -> dict:
    name = f"b3dr-{role}-{uuid.uuid4().hex[:8]}"
    users.create(name, "testpass123", role)
    return {"name": name, "id": users.get_by_username(name)["user_id"]}


def _login(client, user: dict) -> dict:
    r = client.post("/api/auth/login", json={"username": user["name"], "password": "testpass123"})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _project(member: str) -> tuple[str, Path]:
    from hydrahive.projects._paths import ensure_workspace
    from hydrahive.settings import settings

    pid = f"b3d-proj-{uuid.uuid4().hex[:10]}"
    pdir = settings.data_dir / "projects" / pid
    pdir.mkdir(parents=True)
    (pdir / "config.json").write_text(json.dumps({"id": pid, "name": pid, "members": [member], "created_by": member}))
    return pid, ensure_workspace(pid).resolve()


@pytest.fixture
def world(client):
    """Admin mit Projekt, zweiter Admin mit eigenem Projekt, normaler Nutzer (Mitglied im Projekt des ersten)."""
    admin, admin2, normal = _user("admin"), _user("admin"), _user("user")
    pid, ws = _project(admin["name"])
    pid2, ws2 = _project(admin2["name"])
    w = {"admin": admin, "admin2": admin2, "normal": normal, "pid": pid, "ws": ws, "pid2": pid2, "ws2": ws2,
         "h": _login(client, admin), "h2": _login(client, admin2), "hn": _login(client, normal)}
    yield w
    for root in (ws, ws2):
        remove_test_tree(root)


def job(world, *, owner="admin", ws="ws", state="done", glb="models/m.glb", info: dict | None = None, **extra) -> str:
    jid = store.create(user_id=world[owner]["id"], username=world[owner]["name"], workspace=str(world[ws]), backend="fake",
                       image="bild.png", views_json="[]", prompt="", max_triangles=2000, height_m=1.0, quality="fast",
                       name=extra.pop("name", "modell"), timeout_s=1800)
    fields: dict = {"state": state, **extra}
    if state == "done":
        fields.update(result_glb=glb, result_json="models/m.json", progress=1.0, finished_at=1.0)
        if glb == "models/m.glb":
            (world[ws] / "models").mkdir(exist_ok=True)
            (world[ws] / "models" / "m.glb").write_bytes(GLB)
            (world[ws] / "models" / "m.json").write_text(json.dumps(info or {"triangles_out": 1999, "bytes_out": 4321}))
    store.cas(jid, ("queued",), **fields)
    return jid


def url(world, jid: str = "", tail: str = "", pid: str | None = None) -> str:
    base = f"{PREFIX}/projects/{pid or world['pid']}/jobs"
    return f"{base}/{jid}/{tail}".rstrip("/") if jid else base


# ---------- Zugriff ----------

def test_ohne_login_401(client, world):
    assert client.get(url(world)).status_code == 401


def test_nicht_admin_bekommt_403_auch_als_projektmitglied(client, world):
    from hydrahive.settings import settings

    cfg = settings.data_dir / "projects" / world["pid"] / "config.json"
    data = json.loads(cfg.read_text())
    data["members"].append(world["normal"]["name"])
    cfg.write_text(json.dumps(data))
    jid = job(world)
    for method, tail in (("get", ""), ("get", f"{jid}/glb"), ("post", f"{jid}/cancel")):
        r = getattr(client, method)(f"{url(world)}/{tail}".rstrip("/"), headers=world["hn"])
        assert r.status_code == 403, (method, tail, r.status_code)
        assert r.json()["detail"]["code"] == "capability_denied"


def test_admin_darf_liste_lesen(client, world):
    assert client.get(url(world), headers=world["h"]).status_code == 200


def test_fremdes_projekt_ist_404(client, world):
    jid = job(world)
    for method, tail in (("get", ""), ("get", f"{jid}/glb"), ("post", f"{jid}/cancel")):
        r = getattr(client, method)(f"{url(world)}/{tail}".rstrip("/"), headers=world["h2"])
        assert r.status_code == 404 and r.json()["detail"]["code"] == "project_not_found", (method, tail)


def test_unbekanntes_und_boeses_projekt_ist_404(client, world):
    for pid in ("gibt-es-nicht-1234", "..%2F..%2Fetc", "a" * 200):
        assert client.get(url(world, pid=pid), headers=world["h"]).status_code == 404


def test_fremder_auftrag_im_eigenen_projekt_ist_404_und_unsichtbar(client, world):
    from hydrahive.settings import settings

    cfg = settings.data_dir / "projects" / world["pid"] / "config.json"
    data = json.loads(cfg.read_text())
    data["members"].append(world["admin2"]["name"])
    cfg.write_text(json.dumps(data))
    jid = job(world)                                                # gehört admin, nicht admin2
    assert client.get(url(world), headers=world["h2"]).json() == []
    assert client.get(url(world, jid, "glb"), headers=world["h2"]).status_code == 404
    assert client.post(url(world, jid, "cancel"), headers=world["h2"]).status_code == 404


def test_auftrag_aus_anderem_workspace_ist_nicht_abrufbar(client, world):
    jid = job(world, owner="admin2", ws="ws2")
    assert client.get(url(world, jid, "glb"), headers=world["h"]).status_code == 404


# ---------- Liste ----------

def test_liste_zeigt_nur_eigene_auftraege_mit_zustand_und_angaben(client, world):
    done = job(world, info={"triangles_out": 1999, "bytes_out": 4321, "textured": True, "geheim": "x"})
    job(world, state="failed", error_code="bild3d_no_backend", error_text="kein Backend")
    job(world, owner="admin2", ws="ws2")                            # fremd
    rows = client.get(url(world), headers=world["h"]).json()
    assert len(rows) == 2
    by = {r["state"]: r for r in rows}
    assert by["done"]["id"] == done and by["done"]["has_model"] is True and by["done"]["state_text"] == "fertig"
    assert by["done"]["info"] == {"triangles_out": 1999, "bytes_out": 4321, "textured": True}      # nur bekannte Schlüssel
    assert by["failed"]["error"]["code"] == "bild3d_no_backend" and by["failed"]["has_model"] is False
    assert "result_glb" not in json.dumps(rows) and str(world["ws"]) not in json.dumps(rows)         # kein Pfad nach außen
    assert by["done"]["model_file"] == "m.glb" and "model_file" not in by["failed"]                 # nur Dateiname


def test_laufender_auftrag_hat_fortschritt_und_ist_aktiv(client, world):
    job(world, state="running", progress=0.4)
    row = client.get(url(world), headers=world["h"]).json()[0]
    assert row["active"] is True and row["progress"] == 0.4 and row["has_model"] is False


# ---------- Download (P2) ----------

def test_glb_wird_mit_typ_und_dateiname_ausgeliefert(client, world):
    jid = job(world, name="mein-roboter")
    r = client.get(url(world, jid, "glb"), headers=world["h"])
    assert r.status_code == 200 and r.content == GLB
    assert r.headers["content-type"].startswith("model/gltf-binary")
    assert 'mein-roboter.glb' in r.headers["content-disposition"]


def test_glb_per_query_token_fuer_den_viewer(client, world):
    jid = job(world)
    token = world["h"]["Authorization"].split()[1]
    assert client.get(url(world, jid, "glb") + f"?token={token}").status_code == 200


def test_glb_nur_bei_fertigem_auftrag(client, world):
    jid = job(world, state="running")
    assert client.get(url(world, jid, "glb"), headers=world["h"]).status_code == 404


@pytest.mark.parametrize("bad", ["../../etc/passwd", "models/../../x.glb", "/etc/passwd", "models/\x00.glb", ""])
def test_p2_glb_pfad_ausbruch_und_dotdot_werden_abgelehnt(client, world, bad):
    jid = job(world, glb=bad or "models/fehlt.glb")
    if bad == "":
        store.cas(jid, ("done",), result_glb="")
    r = client.get(url(world, jid, "glb"), headers=world["h"])
    assert r.status_code in (400, 404) and b"root:" not in r.content


def test_p2_symlink_auf_datei_wird_abgelehnt(client, world):
    secret = TEST_ROOT / f"geheim-{uuid.uuid4().hex}.glb"
    secret.write_bytes(b"GEHEIM")
    (world["ws"] / "models").mkdir()
    (world["ws"] / "models" / "link.glb").symlink_to(secret)
    jid = job(world, glb="models/link.glb")
    r = client.get(url(world, jid, "glb"), headers=world["h"])
    secret.unlink()
    assert r.status_code == 400 and b"GEHEIM" not in r.content
    assert r.json()["detail"]["code"] == "bild3d_bad_path"


def test_p2_symlink_auf_ordner_wird_abgelehnt(client, world):
    outside = TEST_ROOT / f"aussen-{uuid.uuid4().hex}"
    outside.mkdir()
    (outside / "m.glb").write_bytes(b"GEHEIM")
    (world["ws"] / "models").symlink_to(outside, target_is_directory=True)
    jid = job(world, glb="models/m.glb")
    r = client.get(url(world, jid, "glb"), headers=world["h"])
    remove_test_tree(outside)
    assert r.status_code == 400 and b"GEHEIM" not in r.content


def test_p2_absoluter_pfad_in_anderen_workspace_wird_abgelehnt(client, world):
    (world["ws2"] / "models").mkdir()
    (world["ws2"] / "models" / "m.glb").write_bytes(b"GEHEIM")
    jid = job(world, glb=str(world["ws2"] / "models" / "m.glb"))
    r = client.get(url(world, jid, "glb"), headers=world["h"])
    assert r.status_code == 400 and b"GEHEIM" not in r.content


def test_fehlende_ergebnisdatei_ist_ein_fehler_kein_absturz(client, world):
    jid = job(world, glb="models/weg.glb")
    assert client.get(url(world, jid, "glb"), headers=world["h"]).status_code == 400


def test_info_mit_symlink_oder_kaputtem_json_gibt_leere_angaben(client, world):
    jid = job(world)
    (world["ws"] / "models" / "m.json").write_text("{kein json")
    row = client.get(url(world), headers=world["h"]).json()[0]
    assert row["id"] == jid and row["info"] == {}


# ---------- Abbruch ----------

def test_abbruch_eines_laufenden_auftrags(client, world):
    jid = job(world, state="running")
    assert client.post(url(world, jid, "cancel"), headers=world["h"]).json() == {"ok": True}
    assert store.get(jid)["state"] == "cancelled"


def test_abbruch_eines_fertigen_auftrags_ist_409(client, world):
    jid = job(world)
    r = client.post(url(world, jid, "cancel"), headers=world["h"])
    assert r.status_code == 409 and r.json()["detail"]["code"] == "bild3d_cannot_cancel"
    assert store.get(jid)["state"] == "done"


# ---------- Einhängen ----------

def test_register_haengt_den_router_ein():
    from backend import register
    from hydrahive.modules.context import ModuleContext

    ctx = ModuleContext("bild3d")
    register(ctx)
    assert len(ctx.routers) == 3                    # Seite „3D-Werkstatt“ + Drucker (S4a) + printprep (S1)
    all_paths = {r.path for router in ctx.routers for r in router.routes}
    assert {"/projects/{project_id}/jobs", "/projects/{project_id}/jobs/{job_id}/glb",
            "/projects/{project_id}/jobs/{job_id}/cancel"} <= all_paths
    assert {"/projects/{project_id}/printprep", "/projects/{project_id}/printprep/{job_id}/file/{kind}",
            "/projects/{project_id}/printprep/{job_id}/cancel"} <= all_paths


def test_manifest_schuetzt_die_seite_mit_admin_only():
    manifest = json.loads((MODULE_DIR / "manifest.json").read_text())
    cap = next(c for c in manifest["capabilities"] if c["id"] == "module.bild3d")
    assert cap["default"] == "admin_only"
    assert os.path.exists(MODULE_DIR / "frontend" / "index.tsx")


# ---------- Hilfe (P9) und Menüpunkt ----------

def test_p9_hilfe_beschreibt_die_seite_und_nicht_mehr_keine_seite():
    text = (MODULE_DIR / "frontend" / "help" / "de" / "bild3d.md").read_text(encoding="utf-8")
    assert "keine Seite in der Oberfläche" not in text and "noch keine\nSeite" not in text
    assert "## Die Seite „3D-Werkstatt“" in text
    for wort in ("Projekt", "Zustand", "Ansehen", "Herunterladen", "Abbrechen", "deine eigenen", "Medien", "image_to_3d"):
        assert wort in text, wort


def test_menuepunkt_ist_im_index_deklariert():
    index = (MODULE_DIR / "frontend" / "index.tsx").read_text(encoding="utf-8")
    assert 'path: "/bild3d"' in index and 'icon: "Box"' in index and 'group: "working"' in index and 'area: "medien"' in index
    assert "roles: []" in index                              # Rechte kommen aus der Freigabe module.bild3d, nicht aus Rollen im Menü


# ---------- G1: Druck vorbereiten per job_id (Oberfläche kennt keine Pfade) ----------

def _pp(world, pid=None):
    return f"{PREFIX}/projects/{pid or world['pid']}/printprep"


def test_printprep_per_job_id_nimmt_das_modell_des_eigenen_auftrags(client, world):
    from backend import printprep_store as pstore

    jid = job(world)
    r = client.post(_pp(world), json={"job_id": jid, "height_mm": 80}, headers=world["h"])
    assert r.status_code == 200, r.text
    row = pstore.get_owned(world["admin"]["id"], str(world["ws"]), r.json()["job_id"])
    assert row["model"] == "models/m.glb"


def test_printprep_per_job_id_fremd_oder_unfertig_ist_404(client, world):
    fremd = job(world, owner="admin2", ws="ws2")
    laeuft = job(world, state="running")
    for jid in (fremd, laeuft, "gibt-es-nicht"):
        r = client.post(_pp(world), json={"job_id": jid, "height_mm": 80}, headers=world["h"])
        assert r.status_code == 404 and r.json()["detail"]["code"] == "bild3d_job_not_found", (jid, r.text)


def test_printprep_ohne_model_und_job_id_ist_400(client, world):
    r = client.post(_pp(world), json={"height_mm": 80}, headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_bad_input"


# ---------- Bildvorschau (Auswahl auf der Seite) ----------

def _thumb(world, path: str, pid: str | None = None) -> str:
    return f"{PREFIX}/projects/{pid or world['pid']}/images/thumb"


def _png(path: Path, size=(1200, 800), mode="RGBA") -> None:
    from PIL import Image

    Image.new(mode, size, (200, 30, 30, 128) if mode == "RGBA" else (200, 30, 30)).save(path)


def test_vorschau_ist_kleines_jpeg_aus_dem_workspace(client, world):
    (world["ws"] / "bilder").mkdir(exist_ok=True)
    _png(world["ws"] / "bilder" / "gross.png")
    r = client.get(_thumb(world, ""), params={"path": "bilder/gross.png"}, headers=world["h"])
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "image/jpeg" and r.content[:3] == b"\xff\xd8\xff"
    from PIL import Image
    import io as _io
    img = Image.open(_io.BytesIO(r.content))
    assert max(img.size) == 192 and img.size == (192, 128)              # Seitenverhältnis bleibt
    etag = r.headers["etag"]
    r2 = client.get(_thumb(world, ""), params={"path": "bilder/gross.png"}, headers={**world["h"], "If-None-Match": etag})
    assert r2.status_code == 304 and r2.content == b""


def test_vorschau_mit_token_als_query_fuer_img_tags(client, world):
    _png(world["ws"] / "q.png", size=(50, 50), mode="RGB")
    token = world["h"]["Authorization"].split(" ", 1)[1]
    r = client.get(_thumb(world, ""), params={"path": "q.png", "token": token})
    assert r.status_code == 200 and r.content[:3] == b"\xff\xd8\xff"


def test_vorschau_lehnt_pfadtricks_symlinks_und_fremde_dateien_ab(client, world):
    (world["ws"] / "notiz.txt").write_text("geheim")
    outside = world["ws2"] / "fremd.png"
    _png(outside, size=(20, 20), mode="RGB")
    os.symlink(outside, world["ws"] / "link.png")
    for bad in ("../" + outside.name, str(outside), "link.png", "notiz.txt", "fehlt.png"):
        r = client.get(_thumb(world, ""), params={"path": bad}, headers=world["h"])
        assert r.status_code == 400, (bad, r.status_code)
        assert r.json()["detail"]["code"] in ("bild3d_bad_path", "bild3d_bad_image"), bad
        assert b"geheim" not in r.content


def test_vorschau_kaputtes_bild_und_fremdes_projekt(client, world):
    (world["ws"] / "kaputt.png").write_bytes(b"\x89PNG\r\n\x1a\n" + b"x" * 100)
    r = client.get(_thumb(world, ""), params={"path": "kaputt.png"}, headers=world["h"])
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_bad_image"
    _png(world["ws2"] / "b.png", size=(20, 20), mode="RGB")
    r = client.get(_thumb(world, "", pid=world["pid2"]), params={"path": "b.png"}, headers=world["h"])
    assert r.status_code == 404                                           # fremdes Projekt wie unbekannt
