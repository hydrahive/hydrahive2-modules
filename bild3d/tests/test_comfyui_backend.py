"""Lokales ComfyUI-Backend gegen einen lokalen Fake-ComfyUI-Server: Lebenslauf bis GLB, Modell fehlt, Rechner weg,
nicht-lokale Adresse, Ablauf-Datei, Seed/Steps, Abbruch, Konfiguration, Fehlerbehandlung der Engine. Kein echtes Netz."""
from __future__ import annotations

import asyncio
import json
import socket
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fake_comfyui import CKPT, FakeComfy  # noqa: E402

from backend import backends, comfyui_backend, engine, images, store  # noqa: E402
from backend.backends import JobSpec  # noqa: E402
from backend.comfyui_backend import ComfyUIBackend, build_workflow, seed_for, validate_api_base  # noqa: E402
from backend.errors import TEXTS, Bild3dError  # noqa: E402
from backend.fake_backend import sphere_glb, tiny_glb  # noqa: E402

OWNER = ("user-test", "tester")


def run(coro):
    return asyncio.run(coro)


@pytest.fixture
def comfy():
    fake = FakeComfy(tiny_glb())
    fake.base = fake.start()
    yield fake
    fake.stop()


def make_spec(workspace, *, job_id="job-1", quality="fast") -> JobSpec:
    image = images.load_image(workspace, "bild.png")
    return JobSpec(job_id=job_id, image=image, views=(), prompt="", max_triangles=20000, height_m=1.0, quality=quality)


def error_of(coro) -> Bild3dError:
    with pytest.raises(Bild3dError) as err:
        run(coro)
    return err.value


def unused_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


# ---------- Lebenslauf ----------

def test_lebenslauf_bis_glb(workspace, comfy):
    backend = ComfyUIBackend(comfy.base)
    ref = run(backend.submit(make_spec(workspace)))
    assert ref == "p1"
    assert comfy.calls[:3] == [("GET", "/object_info/ImageOnlyCheckpointLoader"), ("POST", "/upload/image"), ("POST", "/prompt")]
    assert b"bild3d-job-1.png" in comfy.uploads[0]["raw"] and b'name="image"' in comfy.uploads[0]["raw"]
    assert run(backend.poll(ref)).state == "running"                          # 1. Abfrage: noch nicht fertig
    assert run(backend.poll(ref)).state == "done"
    assert run(backend.fetch_result(ref)) == tiny_glb()
    assert comfy.view_query == {"filename": "bild3d_p1_00001_.glb", "subfolder": "bild3d", "type": "output"}


def test_lebenslauf_durch_die_engine_mit_nachbearbeitung(workspace, comfy, monkeypatch):
    import shutil

    if shutil.which("node") is None:
        pytest.skip("node fehlt – gltfpack läuft nicht")
    comfy.glb = sphere_glb(40, 60)
    backends.set_backend(ComfyUIBackend(comfy.base))
    jid = store.create(user_id=OWNER[0], username=OWNER[1], workspace=str(workspace), backend="comfyui", image="bild.png",
                       views_json="[]", prompt="", max_triangles=2000, height_m=1.0, quality="fast", name="kugel", timeout_s=1800)
    for _ in range(6):
        run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "done", job["error_text"]
    assert (workspace / "models" / "kugel.glb").is_file()
    assert comfy.prompts and comfy.prompts[0]["prompt"]["10"]["inputs"]["filename_prefix"] == f"bild3d/{jid}"


def test_save_glb_ausgabe_unter_jedem_schluessel_wird_gefunden(workspace, comfy):
    for key in ("3d", "glb", "meshes", "images"):
        fake = FakeComfy(tiny_glb())
        fake.output_key = key
        base = fake.start()
        try:
            backend = ComfyUIBackend(base)
            ref = run(backend.submit(make_spec(workspace)))
            run(backend.poll(ref))
            assert run(backend.poll(ref)).state == "done", key
        finally:
            fake.stop()


# ---------- Modell fehlt / Rechner weg (P11) ----------

def test_p11_modell_fehlt_ist_verstaendlicher_fehler_und_nichts_wird_abgegeben(workspace):
    fake = FakeComfy(tiny_glb(), checkpoints=["sd_xl_base_1.0.safetensors"])
    base = fake.start()
    try:
        err = error_of(ComfyUIBackend(base).submit(make_spec(workspace)))
    finally:
        fake.stop()
    assert err.code == "bild3d_model_missing" and CKPT in err.detail
    assert "nicht automatisch geladen" in err.text() and "fehlt" in err.text()
    assert fake.calls == [("GET", "/object_info/ImageOnlyCheckpointLoader")]       # kein Upload, kein /prompt, kein Laden
    assert fake.prompts == [] and fake.uploads == []


def test_p11_modell_fehlt_beendet_den_auftrag_in_der_engine_mit_code(workspace):
    fake = FakeComfy(tiny_glb(), checkpoints=[])
    base = fake.start()
    try:
        backends.set_backend(ComfyUIBackend(base))
        jid = store.create(user_id=OWNER[0], username=OWNER[1], workspace=str(workspace), backend="comfyui", image="bild.png",
                           views_json="[]", prompt="", max_triangles=2000, height_m=1.0, quality="fast", name="x", timeout_s=1800)
        run(engine.tick())
    finally:
        fake.stop()
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_model_missing"
    assert "nicht automatisch geladen" in job["error_text"] and fake.prompts == []


def test_p11_rechner_weg_ist_verstaendlicher_fehler(workspace):
    backend = ComfyUIBackend(f"http://127.0.0.1:{unused_port()}")                  # nichts hört dort zu
    for call in (backend.submit(make_spec(workspace)), backend.poll("p1"), backend.fetch_result("p1")):
        err = error_of(call)
        assert err.code == "bild3d_backend_unreachable"
        assert "nicht erreichbar" in err.text() and "Medien-Runtime" in err.text()


def test_p11_rechner_weg_beendet_den_auftrag_in_der_engine_mit_code(workspace):
    backends.set_backend(ComfyUIBackend(f"http://127.0.0.1:{unused_port()}"))
    jid = store.create(user_id=OWNER[0], username=OWNER[1], workspace=str(workspace), backend="comfyui", image="bild.png",
                       views_json="[]", prompt="", max_triangles=2000, height_m=1.0, quality="fast", name="x", timeout_s=1800)
    run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "failed" and job["error_code"] == "bild3d_backend_unreachable"
    assert "nicht erreichbar" in job["error_text"]


def test_zu_grosse_antwort_ist_unreachable(workspace, comfy, monkeypatch):
    monkeypatch.setattr(comfyui_backend, "MAX_JSON_BYTES", 10)                     # jede Antwort „zu groß“
    assert error_of(ComfyUIBackend(comfy.base).submit(make_spec(workspace))).code == "bild3d_backend_unreachable"


def test_http_fehlerstatus_ist_unreachable_mit_statuscode(comfy):
    resp = run(ComfyUIBackend(comfy.base)._request("GET", "/gibt-es-nicht"))
    with pytest.raises(Bild3dError) as caught:
        comfyui_backend._json(resp)
    assert caught.value.code == "bild3d_backend_unreachable" and "404" in caught.value.detail


def test_fehlerdetail_enthaelt_keine_adresse_und_keinen_antworttext(workspace):
    port = unused_port()
    err = error_of(ComfyUIBackend(f"http://127.0.0.1:{port}").poll("p1"))
    assert str(port) not in err.detail and "127.0.0.1" not in err.detail and "127.0.0.1" not in err.text()


# ---------- Adresse: nur lokal ----------

@pytest.mark.parametrize("base", [
    "http://192.168.1.5:8188", "http://example.com", "https://127.0.0.1:8188", "http://127.0.0.1.evil.com", "http://localhost.evil.com",
    "http://user:pw@127.0.0.1:8188", "http://127.0.0.1:8188/api", "http://127.0.0.1:8188/?x=1", "http://[::1]:8188", "http://0.0.0.0:8188",
    "http://127.0.0.2:8188", "ftp://127.0.0.1", "127.0.0.1:8188", "", None, 5, "http://127.0.0.1:99999",
])
def test_nicht_lokale_oder_ungueltige_adressen_werden_abgelehnt(base):
    with pytest.raises(Bild3dError) as err:
        validate_api_base(base)
    assert err.value.code == "bild3d_backend_not_local"


@pytest.mark.parametrize("base,expected", [
    ("http://127.0.0.1:8188", "http://127.0.0.1:8188"), ("http://localhost:8188/", "http://127.0.0.1:8188"),
    ("http://localhost", "http://127.0.0.1"), (" http://127.0.0.1:8189 ", "http://127.0.0.1:8189"),
])
def test_lokale_adressen_werden_akzeptiert(base, expected):
    assert validate_api_base(base) == expected


def test_nicht_lokale_adresse_macht_keinen_netzaufruf(workspace, monkeypatch):
    calls = []

    def blocked(*args, **kwargs):
        calls.append(1)
        raise AssertionError("Netzaufruf")

    monkeypatch.setattr(socket.socket, "connect", blocked)
    monkeypatch.setattr(socket, "getaddrinfo", blocked)
    backend = ComfyUIBackend("http://192.168.1.5:8188")
    for call in (backend.submit(make_spec(workspace)), backend.poll("p1"), backend.fetch_result("p1"), backend.cancel("p1")):
        assert error_of(call).code == "bild3d_backend_not_local"
    assert calls == []


def test_weiterleitung_auf_fremden_rechner_wird_nicht_gefolgt(workspace):
    import http.server
    import threading

    class Redirect(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            self.send_response(302)
            self.send_header("Location", "http://192.0.2.1/evil")
            self.end_headers()

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Redirect)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        err = error_of(ComfyUIBackend(f"http://127.0.0.1:{server.server_address[1]}").poll("p1"))
    finally:
        server.shutdown()
        server.server_close()
    assert err.code == "bild3d_backend_unreachable" and "302" in err.detail


def test_neue_fehlercodes_haben_deutsche_texte():
    for code in ("bild3d_model_missing", "bild3d_backend_unreachable", "bild3d_backend_not_local"):
        assert code in TEXTS and len(TEXTS[code]) > 40


# ---------- Ablauf-Datei ----------

EXPECTED_NODES = {
    "1": ("ImageOnlyCheckpointLoader", {"ckpt_name": "hunyuan_3d_v2.1.safetensors"}),
    "2": ("LoadImage", {"image": "__IMAGE__"}),
    "3": ("ModelSamplingAuraFlow", {"model": ["1", 0], "shift": 1.0}),
    "13": ("CLIPVisionEncode", {"clip_vision": ["1", 1], "image": ["2", 0], "crop": "center"}),
    "6": ("Hunyuan3Dv2Conditioning", {"clip_vision_output": ["13", 0]}),
    "4": ("EmptyLatentHunyuan3Dv2", {"resolution": 4096, "batch_size": 1}),
    "7": ("KSampler", {"model": ["3", 0], "positive": ["6", 0], "negative": ["6", 1], "latent_image": ["4", 0],
                       "seed": "__SEED__", "steps": "__STEPS__", "cfg": 5.0, "sampler_name": "euler", "scheduler": "normal",
                       "denoise": 1.0}),
    "8": ("VAEDecodeHunyuan3D", {"samples": ["7", 0], "vae": ["1", 2], "num_chunks": 8000, "octree_resolution": 256}),
    "9": ("VoxelToMesh", {"voxel": ["8", 0], "algorithm": "surface net", "threshold": 0.6}),
    "10": ("SaveGLB", {"mesh": ["9", 0], "filename_prefix": "__PREFIX__"}),
}


def test_ablauf_datei_enthaelt_genau_die_gemessenen_knoten():
    graph = json.loads(comfyui_backend.WORKFLOW_FILE.read_text())
    assert set(graph) == set(EXPECTED_NODES)
    for node_id, (class_type, inputs) in EXPECTED_NODES.items():
        assert graph[node_id] == {"class_type": class_type, "inputs": inputs}, node_id
    assert comfyui_backend.checkpoint_name() == CKPT


def test_ablauf_nutzt_nur_eingebaute_knoten():
    """Kein Fremdcode: nur die Knoten aus dem Zieldokument 4.5."""
    classes = {n["class_type"] for n in json.loads(comfyui_backend.WORKFLOW_FILE.read_text()).values()}
    assert classes == {"ImageOnlyCheckpointLoader", "LoadImage", "ModelSamplingAuraFlow", "CLIPVisionEncode",
                       "Hunyuan3Dv2Conditioning", "EmptyLatentHunyuan3Dv2", "KSampler", "VAEDecodeHunyuan3D", "VoxelToMesh",
                       "SaveGLB"}


def test_platzhalter_werden_ersetzt_und_die_vorlage_bleibt_unveraendert():
    before = comfyui_backend.WORKFLOW_FILE.read_text()
    graph = build_workflow(image_name="up.png", seed=123, steps=20, prefix="bild3d/abc")
    assert graph["2"]["inputs"]["image"] == "up.png"
    assert graph["7"]["inputs"]["seed"] == 123 and graph["7"]["inputs"]["steps"] == 20
    assert graph["10"]["inputs"]["filename_prefix"] == "bild3d/abc"
    assert "__" not in json.dumps(graph)
    assert comfyui_backend.WORKFLOW_FILE.read_text() == before
    assert comfyui_backend.workflow_template()["7"]["inputs"]["seed"] == "__SEED__"


def test_seed_und_steps_je_quality(workspace, comfy):
    backend = ComfyUIBackend(comfy.base)
    run(backend.submit(make_spec(workspace, job_id="job-fast", quality="fast")))
    run(backend.submit(make_spec(workspace, job_id="job-good", quality="good")))
    fast, good = comfy.prompts[0]["prompt"]["7"]["inputs"], comfy.prompts[1]["prompt"]["7"]["inputs"]
    assert fast["steps"] == 20 and good["steps"] == 30
    assert fast["seed"] == seed_for("job-fast") != good["seed"] == seed_for("job-good")
    assert 0 <= fast["seed"] < 2 ** 32 and seed_for("job-fast") == seed_for("job-fast")
    assert comfy.prompts[0]["prompt"]["2"]["inputs"]["image"] == "bild3d-upload.png"
    assert comfy.prompts[0]["prompt"]["10"]["inputs"]["filename_prefix"] == "bild3d/job-fast"
    assert comfy.prompts[0]["client_id"] == "bild3d-job-fast"


# ---------- Poll, Ergebnis, Abbruch ----------

def test_poll_fehler_in_comfyui_ist_failed(workspace, comfy):
    comfy.state = "error"
    backend = ComfyUIBackend(comfy.base)
    ref = run(backend.submit(make_spec(workspace)))
    status = run(backend.poll(ref))
    assert status.state == "failed" and status.error_code == "comfyui_error"


def test_poll_fertig_ohne_glb_ist_failed(workspace, comfy):
    comfy.state = "no_glb"
    backend = ComfyUIBackend(comfy.base)
    ref = run(backend.submit(make_spec(workspace)))
    run(backend.poll(ref))
    assert run(backend.poll(ref)).state == "failed"


def test_poll_unbekannte_referenz_ist_unknown(workspace, comfy):
    comfy.running = []
    assert run(ComfyUIBackend(comfy.base).poll("p99")).state == "unknown"


def test_poll_wartend_und_laufend_ist_running(workspace, comfy):
    comfy.pending = ["p7"]
    assert run(ComfyUIBackend(comfy.base).poll("p7")).state == "running"


@pytest.mark.parametrize("item", [
    {"filename": "../../etc/passwd.glb", "subfolder": "", "type": "output"},
    {"filename": "x.glb", "subfolder": "../..", "type": "output"},
    {"filename": "x.glb", "subfolder": "/etc", "type": "output"},
    {"filename": "x.glb", "subfolder": "a", "type": "input"},
    {"filename": "x.png", "subfolder": "a", "type": "output"},
    {"filename": "a/b.glb", "subfolder": "", "type": "output"},
    {"filename": 5, "subfolder": "", "type": "output"},
])
def test_unsichere_dateiangaben_aus_der_history_werden_nicht_genommen(workspace, comfy, item):
    comfy.output_item = item
    backend = ComfyUIBackend(comfy.base)
    ref = run(backend.submit(make_spec(workspace)))
    run(backend.poll(ref))
    assert run(backend.poll(ref)).state == "failed"                                # kein sicheres GLB gefunden
    assert error_of(backend.fetch_result(ref)).code == "bild3d_backend_lost"
    assert "/view" not in [path for _, path in comfy.calls]


def test_ergebnis_ueber_dem_groessenlimit_wird_abgelehnt(workspace, comfy, monkeypatch):
    monkeypatch.setattr(comfyui_backend, "MAX_GLB_BYTES", 100)
    comfy.view_body = b"x" * 1000
    backend = ComfyUIBackend(comfy.base)
    ref = run(backend.submit(make_spec(workspace)))
    run(backend.poll(ref))
    err = error_of(backend.fetch_result(ref))
    assert err.code == "bild3d_post_failed" and "zu groß" in err.detail


def test_leeres_ergebnis_ist_backend_lost(workspace, comfy):
    comfy.view_body = b""
    backend = ComfyUIBackend(comfy.base)
    ref = run(backend.submit(make_spec(workspace)))
    run(backend.poll(ref))
    assert error_of(backend.fetch_result(ref)).code == "bild3d_backend_lost"


def test_abbruch_laufender_auftrag_unterbricht_nur_den_eigenen_lauf(workspace, comfy):
    backend = ComfyUIBackend(comfy.base)
    ref = run(backend.submit(make_spec(workspace)))                                # steht in queue_running
    run(backend.cancel(ref))
    assert comfy.interrupts == [{"prompt_id": ref}] and comfy.deleted == []


def test_abbruch_wartender_auftrag_wird_aus_der_warteschlange_genommen(workspace, comfy):
    comfy.pending = ["p5"]
    run(ComfyUIBackend(comfy.base).cancel("p5"))
    assert comfy.deleted == [["p5"]] and comfy.interrupts == []


def test_abbruch_unbekannter_auftrag_macht_nichts(workspace, comfy):
    run(ComfyUIBackend(comfy.base).cancel("p42"))
    assert comfy.interrupts == [] and comfy.deleted == []


# ---------- Konfiguration (api_base nur aus der Runtime-Konfiguration) ----------

def test_ohne_eintrag_in_media_backends_gibt_current_none(monkeypatch):
    monkeypatch.setattr(comfyui_backend, "_load_config", lambda: {"providers": [], "media_backends": []})
    assert backends.current() is None
    monkeypatch.setattr(comfyui_backend, "_load_config", lambda: {})
    assert backends.current() is None


def test_nur_comfyui_eintraege_zaehlen_und_local_gpu_gewinnt(monkeypatch):
    config = {"media_backends": [
        {"id": "schalter", "type": "switch", "api_base": "http://127.0.0.1:1111"},
        {"id": "anderes", "type": "comfyui", "api_base": "http://127.0.0.1:2222"},
        {"id": "local-gpu", "type": "comfyui", "api_base": "http://127.0.0.1:3333"},
    ]}
    monkeypatch.setattr(comfyui_backend, "_load_config", lambda: config)
    current = backends.current()
    assert isinstance(current, ComfyUIBackend) and current.name == "comfyui"
    assert current._base() == "http://127.0.0.1:3333"
    config["media_backends"].pop()
    assert backends.current()._base() == "http://127.0.0.1:2222"                  # ohne local-gpu: der erste comfyui-Eintrag


def test_konfigurierte_nicht_lokale_adresse_gibt_ein_backend_das_ablehnt(workspace, monkeypatch):
    monkeypatch.setattr(comfyui_backend, "_load_config",
                        lambda: {"media_backends": [{"id": "local-gpu", "type": "comfyui", "api_base": "http://gpu.example.com:8188"}]})
    current = backends.current()
    assert current is not None
    assert error_of(current.submit(make_spec(workspace))).code == "bild3d_backend_not_local"


def test_kaputte_konfiguration_ist_kein_backend(monkeypatch):
    def boom():
        raise ValueError("kaputt")

    monkeypatch.setattr(comfyui_backend, "_load_config", boom)
    assert backends.current() is None


def test_set_backend_gewinnt_vor_der_konfiguration(monkeypatch):
    from backend.fake_backend import FakeBackend

    monkeypatch.setattr(comfyui_backend, "_load_config",
                        lambda: {"media_backends": [{"id": "local-gpu", "type": "comfyui", "api_base": "http://127.0.0.1:1"}]})
    fake = FakeBackend()
    backends.set_backend(fake)
    assert backends.current() is fake


def test_api_base_kommt_nie_aus_dem_auftrag(workspace, comfy):
    """JobSpec und Auftrag haben kein Adressfeld; ein Prompt mit URL ändert nichts am Ziel."""
    assert not any("base" in f or "url" in f for f in JobSpec.__dataclass_fields__)
    spec = JobSpec(job_id="j", image=make_spec(workspace).image, views=(), prompt="http://192.168.0.9:8188", max_triangles=5000,
                   height_m=1.0, quality="fast")
    run(ComfyUIBackend(comfy.base).submit(spec))
    assert all("192.168" not in json.dumps(p) for p in comfy.prompts)
