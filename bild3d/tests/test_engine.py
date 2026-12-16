"""Auftrags-Engine gegen das Fake-Backend: Lebenslauf, Fehler, Zeitlimit, Abbruch, hängendes Backend (P8), Neustart."""
from __future__ import annotations

import asyncio
import json
import shutil
import time

import pytest

from backend import backends, engine, store
from backend.errors import Bild3dError
from backend.fake_backend import FakeBackend, sphere_glb, tiny_glb

OWNER = ("user-test", "tester")


def run(coro):
    return asyncio.run(coro)


def make_job(workspace, *, user=OWNER, timeout_s=1800, backend="fake", name="bild", image="bild.png", views=()):
    return store.create(
        user_id=user[0], username=user[1], workspace=str(workspace), backend=backend, image=image,
        views_json=json.dumps(list(views)), prompt="", max_triangles=20000, height_m=1.0, quality="fast", name=name,
        timeout_s=timeout_s)


def ticks(n: int) -> None:
    for _ in range(n):
        run(engine.tick())


def state(job_id: str) -> str:
    return store.get(job_id)["state"]


@pytest.fixture
def fake():
    backend = FakeBackend(steps=2)
    backends.set_backend(backend)
    return backend


# --- Lebenslauf ----------------------------------------------------------------------------------------------------

def test_lebenslauf_queued_bis_done_mit_ergebnisdateien(workspace, fake):
    jid = make_job(workspace)
    assert state(jid) == "queued"
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "running" and job["backend_ref"] == "fake-1" and job["started_at"] is not None
    run(engine.tick())                                                  # 1. Abfrage: noch am Rechnen
    mid = store.get(jid)
    assert mid["state"] == "running" and 0 < mid["progress"] < 1
    run(engine.tick())                                                  # 2. Abfrage: fertig → post → done
    done = store.get(jid)
    assert done["state"] == "done" and done["progress"] == 1.0 and done["error_code"] is None
    assert done["result_glb"] == "models/bild.glb" and done["result_json"] == "models/bild.json"
    raw = (workspace / "models" / "bild.glb").read_bytes()
    assert raw != tiny_glb() and raw[:4] == b"glTF"                      # nachbearbeitet, nicht das rohe Fake-GLB
    info = json.loads((workspace / "models" / "bild.json").read_text())
    assert info["job_id"] == jid and info["source"] == "bild.png" and info["backend"] == "fake"
    assert info["postprocessed"] is True
    assert done["finished_at"] is not None


def test_spec_enthaelt_gelesenes_bild_nie_einen_pfad(workspace, fake):
    jid = make_job(workspace)
    run(engine.tick())
    spec = fake.submitted[0]
    assert spec.job_id == jid and spec.image.fmt == "PNG" and spec.image.rel == "bild.png"
    assert spec.max_triangles == 20000 and spec.quality == "fast"


def test_gleicher_name_wird_nicht_ueberschrieben(workspace, fake):
    a, b = make_job(workspace, name="figur"), make_job(workspace, name="figur")
    ticks(8)
    assert state(a) == "done" and state(b) == "done"
    assert {store.get(a)["result_glb"], store.get(b)["result_glb"]} == {"models/figur.glb", "models/figur-2.glb"}


# --- Fehler --------------------------------------------------------------------------------------------------------

def test_backend_meldet_fehler_wird_failed_mit_code(workspace):
    backends.set_backend(FakeBackend(steps=1, fail_code="out_of_memory"))
    jid = make_job(workspace)
    ticks(3)
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_backend_error"
    assert "out_of_memory" in job["error_text"] and job["finished_at"] is not None
    assert not (workspace / "models").exists()


def test_fehlertext_des_backends_wird_nicht_roh_uebernommen(workspace):
    backends.set_backend(FakeBackend(steps=1, fail_code="<script>alert(1)</script> /etc/passwd"))
    jid = make_job(workspace)
    ticks(3)
    text = store.get(jid)["error_text"]
    assert "<" not in text and "/" not in text.split("(")[-1]


def test_ohne_backend_wird_der_auftrag_failed_no_backend(workspace):
    jid = make_job(workspace)
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_no_backend"
    assert "Cloud" in job["error_text"]


def test_bild_wird_beim_start_erneut_geprueft(workspace, fake):
    (workspace / "kaputt.png").write_bytes(b"das ist kein bild")
    jid = make_job(workspace, image="kaputt.png")
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_bad_image"
    assert fake.submitted == []                                          # nichts ans Backend gegeben


def test_symlink_nach_dem_anlegen_wird_beim_start_abgelehnt(workspace, fake):
    jid = make_job(workspace)
    (workspace / "bild.png").unlink()
    (workspace / "bild.png").symlink_to("/etc/hostname")
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_bad_path" and fake.submitted == []


def test_abgabe_scheitert_wird_failed(workspace):
    class Broken(FakeBackend):
        async def submit(self, spec):
            raise RuntimeError("Verbindung weg")

    backends.set_backend(Broken())
    jid = make_job(workspace)
    run(engine.tick())
    assert store.get(jid)["error_code"] == "bild3d_backend_error"


def test_backend_kennt_auftrag_nicht_mehr_ist_verloren(workspace, fake):
    jid = make_job(workspace)
    run(engine.tick())
    fake.forget_all = True
    run(engine.tick())
    assert store.get(jid)["error_code"] == "bild3d_backend_lost"


def test_kaputtes_ergebnis_wird_failed_und_nichts_abgelegt(workspace):
    backends.set_backend(FakeBackend(steps=1, glb=b"kein glb"))
    jid = make_job(workspace)
    ticks(3)
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_post_failed"
    assert not (workspace / "models").exists() or not list((workspace / "models").iterdir())


# --- Zeitlimit -----------------------------------------------------------------------------------------------------

def test_zeitlimit_beendet_den_auftrag_und_ruft_cancel(workspace, fake_clock):
    fake = FakeBackend(never_finish=True)
    backends.set_backend(fake)
    jid = make_job(workspace, timeout_s=60)
    run(engine.tick())
    fake_clock[0] += 59
    run(engine.tick())
    assert state(jid) == "running"                                       # knapp unter dem Limit
    fake_clock[0] += 2
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_timeout"
    assert fake.cancelled == ["fake-1"]


def test_zeitlimit_gegenprobe_ohne_ablauf_laeuft_der_auftrag_weiter(workspace, fake_clock):
    fake = FakeBackend(never_finish=True)
    backends.set_backend(fake)
    jid = make_job(workspace, timeout_s=3600)
    run(engine.tick())
    fake_clock[0] += 3000
    ticks(3)
    assert state(jid) == "running" and fake.cancelled == []


def test_zeitlimit_zaehlt_ab_dem_start_nicht_ab_dem_anlegen(workspace, fake_clock):
    """Ein Auftrag, der lange in der Warteschlange stand, bekommt trotzdem sein volles Zeitlimit."""
    fake = FakeBackend(never_finish=True)
    backends.set_backend(fake)
    first, second = make_job(workspace, timeout_s=100, name="eins"), make_job(workspace, timeout_s=100, name="zwei")
    run(engine.tick())                                                   # nur `first` startet
    fake_clock[0] += 90
    run(engine.tick())
    fake_clock[0] += 20                                                  # first: 110 s > 100 → Zeitlimit
    run(engine.tick())
    assert state(first) == "failed"
    run(engine.tick())                                                   # second startet erst jetzt
    assert state(second) == "running"
    fake_clock[0] += 50
    run(engine.tick())
    assert state(second) == "running"                                    # 50 s seit Start, obwohl 160 s seit Anlegen


# --- Abbruch -------------------------------------------------------------------------------------------------------

def test_abbruch_ruft_backend_cancel_und_loescht_die_referenz(workspace, fake):
    jid = make_job(workspace)
    run(engine.tick())
    assert store.cas(jid, store.ACTIVE, state="cancelled", finished_at=1.0)
    run(engine.tick())
    assert fake.cancelled == ["fake-1"]
    assert store.get(jid)["backend_ref"] is None
    run(engine.tick())
    assert fake.cancelled == ["fake-1"]                                  # nur einmal gemeldet
    assert state(jid) == "cancelled"


def test_abbruch_vor_dem_start_startet_nichts(workspace, fake):
    jid = make_job(workspace)
    assert store.cas(jid, store.ACTIVE, state="cancelled", finished_at=1.0)
    ticks(3)
    assert fake.submitted == [] and fake.cancelled == [] and state(jid) == "cancelled"


def test_abbruch_waehrend_der_abgabe_gibt_das_backend_wieder_frei(workspace):
    jid_box: list[str] = []

    class AbortDuringSubmit(FakeBackend):
        async def submit(self, spec):
            ref = await super().submit(spec)
            store.cas(jid_box[0], ("running",), state="cancelled", finished_at=1.0)
            return ref

    fake = AbortDuringSubmit()
    backends.set_backend(fake)
    jid_box.append(make_job(workspace))
    run(engine.tick())
    assert state(jid_box[0]) == "cancelled" and fake.cancelled == ["fake-1"]


def test_abbruch_waehrend_des_ablegens_hinterlaesst_keine_dateien(workspace, fake, monkeypatch):
    jid = make_job(workspace)
    ticks(2)                                                             # running, 1 Abfrage
    from backend import post

    real = post.finalize

    def finalize_then_cancel(job, glb, stats=None):
        out = real(job, glb, stats)
        store.cas(job["id"], ("post",), state="cancelled", finished_at=1.0)
        return out

    monkeypatch.setattr(post, "finalize", finalize_then_cancel)
    run(engine.tick())
    assert state(jid) == "cancelled"
    assert not list((workspace / "models").glob("*"))


# --- P8: hängendes Backend blockiert nichts --------------------------------------------------------------------------

def test_P8_haengende_abfrage_blockiert_den_tick_nicht(workspace, fake, monkeypatch):
    monkeypatch.setattr(engine, "BACKEND_CALL_TIMEOUT", 0.2)
    jid = make_job(workspace)
    run(engine.tick())                                                   # läuft
    fake.hang_poll = True
    t0 = time.monotonic()
    run(engine.tick())                                                   # würde ohne Zeitlimit 3600 s hängen
    assert time.monotonic() - t0 < 5
    job = store.get(jid)
    assert job["state"] == "running" and job["poll_failures"] == 1       # noch nicht verloren, aber gezählt


def test_P8_haengende_abgabe_blockiert_nicht_und_der_auftrag_scheitert(workspace, monkeypatch):
    fake = FakeBackend()
    fake.hang_submit = True
    backends.set_backend(fake)
    monkeypatch.setattr(engine, "BACKEND_CALL_TIMEOUT", 0.2)
    jid = make_job(workspace)
    t0 = time.monotonic()
    run(engine.tick())
    assert time.monotonic() - t0 < 5
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_backend_lost"


def test_P8_nach_mehreren_haengern_in_folge_gilt_das_backend_als_verloren(workspace, fake, monkeypatch):
    monkeypatch.setattr(engine, "BACKEND_CALL_TIMEOUT", 0.1)
    jid = make_job(workspace)
    run(engine.tick())
    fake.hang_poll = True
    for _ in range(engine.MAX_POLL_FAILURES):
        run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_backend_lost"


def test_P8_haengendes_backend_haelt_andere_auftraege_im_selben_tick_nicht_auf(workspace, monkeypatch):
    """Ein Abbruch-Hinweis an ein hängendes Backend darf den Start/Fortschritt anderer Arbeit nicht verzögern."""
    monkeypatch.setattr(engine, "BACKEND_CALL_TIMEOUT", 0.3)
    fake = FakeBackend(steps=1)
    backends.set_backend(fake)
    stuck = make_job(workspace, name="haengt")
    run(engine.tick())
    store.cas(stuck, store.ACTIVE, state="cancelled", finished_at=1.0)
    fake.hang_poll = True                                                # cancel antwortet, poll hängt: Abbruch-Meldung geht durch
    other = make_job(workspace, name="andere")
    t0 = time.monotonic()
    ticks(2)
    assert time.monotonic() - t0 < 5
    assert store.get(other)["state"] in ("running", "done")


def test_P8_der_tick_selbst_ist_kurz_der_auftrag_laeuft_ueber_viele_ticks(workspace, fake):
    """Ein langer Auftrag (viele Abfragen) hält keinen einzelnen Tick lang auf: jeder Tick kehrt sofort zurück."""
    fake.steps = 50
    jid = make_job(workspace)
    longest = 0.0
    for _ in range(20):
        t0 = time.monotonic()
        run(engine.tick())
        longest = max(longest, time.monotonic() - t0)
    assert state(jid) == "running" and longest < 1.0


# --- ein laufender Auftrag je Backend --------------------------------------------------------------------------------

def test_nur_ein_laufender_auftrag_je_backend(workspace, fake):
    a, b, c = (make_job(workspace, name=n) for n in ("a", "b", "c"))
    run(engine.tick())
    assert [state(x) for x in (a, b, c)] == ["running", "queued", "queued"]
    assert len(fake.submitted) == 1
    run(engine.tick())
    assert [state(x) for x in (a, b, c)] == ["running", "queued", "queued"]
    run(engine.tick())                                                   # a fertig
    assert state(a) == "done" and state(b) == "queued"
    run(engine.tick())                                                   # b startet erst jetzt
    assert [state(x) for x in (a, b, c)] == ["done", "running", "queued"]
    assert len(fake.submitted) == 2


def test_reihenfolge_ist_die_des_anlegens(workspace, fake):
    first, second = make_job(workspace, name="erster"), make_job(workspace, name="zweiter")
    run(engine.tick())
    assert state(first) == "running" and state(second) == "queued"


def test_gegenprobe_ohne_sperre_wuerden_alle_gleichzeitig_laufen(workspace, fake, monkeypatch):
    """Zeigt, dass der Test oben die Sperre prüft: mit gefälschtem „kein Backend belegt“ starten beide."""
    make_job(workspace, name="a")
    make_job(workspace, name="b")
    real_active = store.active
    monkeypatch.setattr(engine.store, "active", lambda: [dict(j, backend="anderes") if j["state"] != "queued" else j for j in real_active()])
    ticks(2)
    assert len(fake.submitted) == 2


def test_auftraege_verschiedener_nutzer_teilen_sich_dieselbe_sperre(workspace, fake):
    a = make_job(workspace, user=("user-a", "a"), name="a")
    b = make_job(workspace, user=("user-b", "b"), name="b")
    run(engine.tick())
    assert sorted([state(a), state(b)]) == ["queued", "running"]


# --- Neustart (Gegenprobe: Zustand liegt nur in der DB) --------------------------------------------------------------

def test_neustart_laufender_auftrag_geht_mit_neuer_engine_weiter(workspace):
    fake = FakeBackend(steps=3)
    backends.set_backend(fake)
    jid = make_job(workspace)
    run(engine.tick())
    run(engine.tick())
    assert state(jid) == "running"
    import importlib
    importlib.reload(engine)                                             # „Neustart“: keine Erinnerung im Speicher
    run(engine.tick())
    run(engine.tick())
    assert state(jid) == "done"
    assert (workspace / "models" / "bild.glb").is_file()
    assert len(fake.submitted) == 1                                      # nicht noch einmal abgegeben


def test_neustart_gegenprobe_ohne_zustand_in_der_db_waere_der_auftrag_weg(workspace):
    """Ein Backend, das nach dem Neustart neu ist (kennt die Referenz nicht), macht den Verlust sichtbar – nicht still."""
    jid = make_job(workspace)
    backends.set_backend(FakeBackend(steps=3))
    run(engine.tick())
    backends.set_backend(FakeBackend(steps=3))                           # neue Instanz: keine Aufträge bekannt
    run(engine.tick())
    assert store.get(jid)["error_code"] == "bild3d_backend_lost"


def test_neustart_in_post_holt_das_ergebnis_noch_einmal(workspace):
    fake = FakeBackend(steps=1)
    backends.set_backend(fake)
    jid = make_job(workspace)
    run(engine.tick())
    assert store.cas(jid, ("running",), state="post", progress=1.0)       # Absturz mitten in „post“
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "done" and (workspace / "models" / "bild.glb").is_file()


def test_neustart_zwischen_uebernahme_und_abgabe_endet_mit_interrupted(workspace, fake):
    jid = make_job(workspace)
    assert store.cas(jid, ("queued",), state="running", backend="fake", started_at=1.0)   # übernommen, nie abgegeben
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_interrupted" and fake.submitted == []


def test_zwei_ticks_gleichzeitig_starten_einen_auftrag_nur_einmal(workspace, fake):
    jid = make_job(workspace)

    async def both():
        await asyncio.gather(engine.tick(), engine.tick())

    run(both())
    assert len(fake.submitted) == 1 and state(jid) == "running"


def test_ein_fehler_in_einem_auftrag_wirft_den_tick_nicht_um(workspace, fake, monkeypatch):
    bad = make_job(workspace, name="schlecht")
    run(engine.tick())
    good_backend = fake

    async def boom(job, backend):
        raise RuntimeError("unerwartet")

    monkeypatch.setattr(engine, "_advance", boom)
    run(engine.tick())                                                   # darf nicht werfen
    assert state(bad) == "running" and good_backend is fake


def test_leerer_tick_ohne_auftraege_tut_nichts(fake):
    run(engine.tick())
    assert fake.polls == 0 and fake.submitted == []


def test_register_haengt_migration_job_und_alle_werkzeuge_ein():
    import backend

    class Ctx:
        def __init__(self):
            self.migrations, self.jobs, self.tools, self.routers = None, [], [], []

        def register_migrations(self, rel):
            self.migrations = rel

        def register_router(self, router):
            self.routers.append(router)

        def register_job(self, name, fn, interval_seconds, *, initial_delay_seconds=5.0):
            self.jobs.append((name, fn, interval_seconds))

        def register_tool(self, tool):
            self.tools.append(tool)

    ctx = Ctx()
    backend.register(ctx)
    assert ctx.migrations == "migrations"
    job_names = [n for n, _, _ in ctx.jobs]
    assert job_names == ["tick", "printer_poll", "printprep_tick"]  # S4a: Drucker-Poll, S1: Druckvorbereitung
    tick_fn = dict((n, f) for n, f, _ in ctx.jobs)["tick"]
    # Nicht „is engine.tick“: andere Tests laden `engine` per importlib.reload neu (Neustart-Probe) – dann ist das
    # eingehängte Objekt die ältere Fassung derselben Funktion. Geprüft wird, dass es die tick-Funktion der Engine ist.
    assert (tick_fn.__module__, tick_fn.__qualname__) == (engine.tick.__module__, engine.tick.__qualname__)
    assert all(interval > 0 for _, _, interval in ctx.jobs)
    assert sorted(t.name for t in ctx.tools) == [
        "image_to_3d", "image_to_3d_status", "print_colors", "print_prepare", "print_prepare_status", "printer_camera",
        "printer_list", "printer_precheck", "printer_status", "printer_upload", "web3d_vendor",
    ]
    assert len(ctx.routers) == 3                                  # E3 (3D-Werkstatt) + S4a (Drucker) + S1 (printprep)


# --- Nachbearbeitung im Zustand post (E1d) -----------------------------------------------------------------------------

def _measure(glb: bytes):
    from backend import mesh

    doc, _ = mesh.read_glb(glb)
    lo, hi = mesh.world_box(doc)
    return mesh.count_triangles(doc), lo, hi


@pytest.mark.skipif(shutil.which("node") is None, reason="node fehlt – gltfpack läuft nicht, Test übersprungen")
def test_p4_lebenslauf_endet_mit_nachbearbeitetem_glb(workspace):
    raw = sphere_glb(60, 100)                                            # 12 000 Dreiecke, Mitte weit weg vom Boden
    backends.set_backend(FakeBackend(steps=2, glb=raw))
    jid = store.create(user_id=OWNER[0], username=OWNER[1], workspace=str(workspace), backend="fake", image="bild.png",
                       views_json="[]", prompt="", max_triangles=3000, height_m=2.0, quality="fast", name="kugel",
                       timeout_s=1800)
    tri_raw, lo_raw, _ = _measure(raw)
    assert tri_raw == 12000 and lo_raw[1] > 5
    ticks(4)
    job = store.get(jid)
    assert job["state"] == "done", job["error_text"]
    out = (workspace / "models" / "kugel.glb").read_bytes()
    tri, lo, hi = _measure(out)
    assert tri <= 3000 * 1.05                                            # P4: Dreieckszahl ≤ Ziel + 5 %
    assert lo[1] == pytest.approx(0.0, abs=1e-4) and hi[1] - lo[1] == pytest.approx(2.0, abs=1e-3)   # P3: Boden, Höhe
    assert (lo[0] + hi[0]) / 2 == pytest.approx(0.0, abs=1e-4) and (lo[2] + hi[2]) / 2 == pytest.approx(0.0, abs=1e-4)
    assert len(out) < len(raw)
    info = json.loads((workspace / "models" / "kugel.json").read_text())
    assert info["postprocessed"] is True and info["triangles_in"] == 12000 and info["triangles_out"] == tri
    assert info["bytes_in"] == len(raw) and info["bytes_out"] == len(out) == info["bytes"] and info["height_m"] == 2.0
    assert info["scale"] > 0 and info["box"]["min"][1] == pytest.approx(0.0, abs=1e-4)
    assert "gltfpack_args" not in info and str(workspace) not in json.dumps(info)


def test_nachbearbeitung_ohne_node_beendet_den_auftrag_mit_node_missing(workspace, fake, monkeypatch):
    from backend import mesh

    monkeypatch.setattr(mesh, "find_node", lambda: None)
    jid = make_job(workspace)
    ticks(4)
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_node_missing"
    assert "Node.js" in job["error_text"]
    assert not (workspace / "models").exists()                           # kein rohes GLB abgelegt


def test_nachbearbeitung_zeitlimit_beendet_den_auftrag_mit_timeout(workspace, fake, monkeypatch):
    from backend import mesh

    async def slow(raw, **kwargs):
        raise Bild3dError("bild3d_timeout", "Nachbearbeitung")

    monkeypatch.setattr(mesh, "process", slow)
    jid = make_job(workspace)
    ticks(4)
    assert store.get(jid)["state"] == "failed" and store.get(jid)["error_code"] == "bild3d_timeout"
    assert not (workspace / "models").exists()


def test_nachbearbeitung_bekommt_werte_aus_dem_auftrag_und_das_zeitlimit(workspace, fake, monkeypatch):
    from backend import mesh

    seen = {}

    async def spy(raw, **kwargs):
        seen.update(kwargs)
        return raw, {"triangles_in": 1, "triangles_out": 1, "bytes_in": len(raw), "bytes_out": len(raw), "box": {},
                     "height_m": kwargs["height_m"], "scale": 1.0, "translation": [0, 0, 0], "duration_s": 0.1}

    monkeypatch.setattr(mesh, "process", spy)
    jid = store.create(user_id=OWNER[0], username=OWNER[1], workspace=str(workspace), backend="fake", image="bild.png",
                       views_json="[]", prompt="", max_triangles=7000, height_m=1.7, quality="fast", name="x", timeout_s=1800)
    ticks(4)
    assert store.get(jid)["state"] == "done"
    image = seen.pop("image")                                            # das Eingabebild wird für die Farbe mitgegeben
    assert image[:4] == b"\x89PNG" and seen == {"max_triangles": 7000, "height_m": 1.7, "timeout_s": engine.MESH_TIMEOUT}
    assert engine.MESH_TIMEOUT == 120.0


def test_kaputtes_glb_vom_backend_beendet_den_auftrag_mit_post_failed(workspace, monkeypatch):
    backends.set_backend(FakeBackend(steps=2, glb=b"das ist kein glb"))
    jid = make_job(workspace)
    ticks(4)
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_post_failed"
    assert not (workspace / "models").exists()


def test_nachbearbeitung_haengt_den_tick_nicht_auf(workspace, fake, monkeypatch):
    """Die Nachbearbeitung läuft asynchron (Unterprozess): ein langsamer Lauf hält andere Aufträge und den Tick nicht auf."""
    from backend import mesh

    async def slow(raw, **kwargs):
        await asyncio.sleep(0.3)
        raise Bild3dError("bild3d_timeout", "Nachbearbeitung")

    monkeypatch.setattr(mesh, "process", slow)
    jid = make_job(workspace)
    ticks(3)
    other = make_job(workspace, name="zwei")
    t0 = time.monotonic()
    run(engine.tick())
    assert time.monotonic() - t0 < 5 and state(other) in ("queued", "running")
    assert state(jid) == "failed"
