"""P7: `vendor_into` kopiert genau die Dateien der mitgelieferten three.js-Kopie, prüft Prüfsummen, lehnt Pfad-Ausbruch ab,
und eine Seite mit importmap lädt `GLTFLoader` samt GLB im Browser ohne Netz.

Bewusst ohne conftest.py: der Test braucht weder Datenbank noch HydraHive-Kern.
"""
from __future__ import annotations

import functools
import hashlib
import http.server
import json
import shutil
import sys
import threading
from pathlib import Path

import pytest

MODULE_DIR = Path(__file__).resolve().parents[1]
if str(MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(MODULE_DIR))

from backend import web3d  # noqa: E402
from backend.errors import Bild3dError  # noqa: E402
from backend.fake_backend import tiny_glb  # noqa: E402

VENDOR = MODULE_DIR / "vendor" / "three"

# Die verbindliche Liste (Zieldokument 4.4/4.6, Abschnitt 'Wunschliste' des Auftrags E1c); `three.core.js` muss dabei sein.
EXPECTED = sorted([
    "LICENSE",
    "build/three.module.js", "build/three.core.js",
    "examples/jsm/controls/OrbitControls.js",
    "examples/jsm/loaders/GLTFLoader.js", "examples/jsm/loaders/DRACOLoader.js", "examples/jsm/loaders/KTX2Loader.js",
    "examples/jsm/utils/BufferGeometryUtils.js", "examples/jsm/utils/SkeletonUtils.js", "examples/jsm/utils/WorkerPool.js",
    "examples/jsm/math/ColorSpaces.js",
    "examples/jsm/postprocessing/EffectComposer.js", "examples/jsm/postprocessing/RenderPass.js",
    "examples/jsm/postprocessing/UnrealBloomPass.js", "examples/jsm/postprocessing/OutputPass.js",
    "examples/jsm/postprocessing/ShaderPass.js", "examples/jsm/postprocessing/MaskPass.js",
    "examples/jsm/postprocessing/Pass.js",
    "examples/jsm/shaders/CopyShader.js", "examples/jsm/shaders/LuminosityHighPassShader.js",
    "examples/jsm/shaders/OutputShader.js",
    "examples/jsm/libs/meshopt_decoder.module.js", "examples/jsm/libs/ktx-parse.module.js",
    "examples/jsm/libs/zstddec.module.js",
    "examples/jsm/libs/basis/basis_transcoder.js", "examples/jsm/libs/basis/basis_transcoder.wasm",
    "examples/jsm/libs/draco/gltf/draco_decoder.js", "examples/jsm/libs/draco/gltf/draco_decoder.wasm",
    "examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js",
])
GENERATED = {"importmap.json", "importmap.html"}


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _files_under(root: Path) -> list[str]:
    return sorted(p.relative_to(root).as_posix() for p in root.rglob("*") if p.is_file())


# ---------- die mitgelieferte Kopie selbst ----------

def test_manifest_listet_genau_die_erwartete_liste():
    manifest = json.loads((VENDOR / "MANIFEST.json").read_text())
    assert manifest["version"] == "0.184.0"
    assert sorted(manifest["files"]) == EXPECTED
    assert "build/three.core.js" in manifest["files"]


def test_kopie_im_modul_stimmt_mit_manifest_und_hat_nichts_extra():
    manifest = json.loads((VENDOR / "MANIFEST.json").read_text())
    on_disk = [f for f in _files_under(VENDOR) if f not in ("MANIFEST.json",)]
    assert on_disk == EXPECTED
    for rel, digest in manifest["files"].items():
        assert _sha(VENDOR / rel) == digest, rel


def test_lizenz_ist_mit_und_three_version_passt():
    text = (VENDOR / "LICENSE").read_text()
    assert text.startswith("The MIT License") and "three.js authors" in text
    assert 'REVISION = \'184\'' in (VENDOR / "build" / "three.core.js").read_text()


def test_alle_relativen_importe_sind_in_der_kopie_aufloesbar():
    import re
    pattern = re.compile(r"""from\s*['"](\.[^'"]+)['"]""")
    for js in VENDOR.rglob("*.js"):
        for rel in pattern.findall(js.read_text()):
            assert (js.parent / rel).resolve().is_file(), f"{js.relative_to(VENDOR)} importiert {rel}"


# ---------- vendor_into ----------

def test_vendor_into_kopiert_exakt_die_liste_mit_gleichen_pruefsummen(tmp_path):
    ws = tmp_path / "ws"
    ws.mkdir()
    res = web3d.vendor_into(ws, "web/diorama")
    dest = ws / "web" / "diorama" / "vendor" / "three"
    assert res["dir"] == "web/diorama/vendor/three"
    assert [f["path"] for f in res["files"]] == EXPECTED
    assert res["count"] == len(EXPECTED)
    assert res["total_bytes"] == sum(f["size"] for f in res["files"]) == sum((VENDOR / r).stat().st_size for r in EXPECTED)
    # genau die Liste (plus die zwei erzeugten Vorlagen), nichts sonst
    assert set(_files_under(dest)) == set(EXPECTED) | GENERATED
    for rel in EXPECTED:
        assert _sha(dest / rel) == _sha(VENDOR / rel), rel
    assert "build/three.core.js" in _files_under(dest)


def test_importmap_vorlage(tmp_path):
    res = web3d.vendor_into(tmp_path, "site")
    dest = tmp_path / "site" / "vendor" / "three"
    data = json.loads((dest / "importmap.json").read_text())
    assert data == res["importmap"]
    assert data["imports"]["three"] == "./vendor/three/build/three.module.js"
    assert data["imports"]["three/addons/"] == "./vendor/three/examples/jsm/"
    html = (dest / "importmap.html").read_text()
    assert '<script type="importmap">' in html and "three/addons/" in html
    for target in data["imports"].values():          # die Ziele der Vorlage existieren wirklich
        assert (tmp_path / "site" / target).exists()


def test_vendor_into_ist_wiederholbar(tmp_path):
    first = web3d.vendor_into(tmp_path, "a")
    second = web3d.vendor_into(tmp_path, "a")
    assert first["files"] == second["files"]


def test_absoluter_pfad_im_workspace_geht(tmp_path):
    res = web3d.vendor_into(tmp_path, str(tmp_path / "abs"))
    assert res["target"] == "abs" and (tmp_path / "abs" / "vendor" / "three" / "build" / "three.core.js").is_file()


@pytest.mark.parametrize("bad", [
    "", "   ", "..", "../x", "a/../../x", "a/..", "/etc", "/tmp/anderswo", ".", "./", "a\x00b", "a\\..\\b", "x" * 2000,
])
def test_pfad_ausbruch_abgelehnt(tmp_path, bad):
    ws = tmp_path / "ws"
    ws.mkdir()
    before = _files_under(tmp_path)
    with pytest.raises(Bild3dError) as err:
        web3d.vendor_into(ws, bad)
    assert err.value.code == "bild3d_bad_path"
    assert _files_under(tmp_path) == before          # nichts geschrieben


def test_symlink_als_zielordner_abgelehnt(tmp_path):
    ws, outside = tmp_path / "ws", tmp_path / "outside"
    ws.mkdir(); outside.mkdir()
    (ws / "link").symlink_to(outside, target_is_directory=True)
    with pytest.raises(Bild3dError) as err:
        web3d.vendor_into(ws, "link")
    assert err.value.code == "bild3d_bad_path"
    assert _files_under(outside) == []


def test_symlink_mitten_im_pfad_und_in_vendor_abgelehnt(tmp_path):
    ws, outside = tmp_path / "ws", tmp_path / "outside"
    (ws / "a").mkdir(parents=True); outside.mkdir()
    (ws / "a" / "b").symlink_to(outside, target_is_directory=True)
    with pytest.raises(Bild3dError):
        web3d.vendor_into(ws, "a/b/c")
    (ws / "x").mkdir()
    (ws / "x" / "vendor").symlink_to(outside, target_is_directory=True)
    with pytest.raises(Bild3dError):
        web3d.vendor_into(ws, "x")
    assert _files_under(outside) == []


def test_symlink_als_vorhandene_zieldatei_und_unterordner_abgelehnt(tmp_path):
    ws, outside = tmp_path / "ws", tmp_path / "outside"
    ws.mkdir(); outside.mkdir()
    victim = outside / "victim.txt"
    victim.write_text("unberuehrt")
    dest = ws / "p" / "vendor" / "three" / "build"
    dest.mkdir(parents=True)
    (dest / "three.core.js").symlink_to(victim)               # Link auf eine Datei
    with pytest.raises(Bild3dError) as err:
        web3d.vendor_into(ws, "p")
    assert err.value.code == "bild3d_bad_path"
    assert victim.read_text() == "unberuehrt"
    sub = ws / "q" / "vendor" / "three"                         # frischer Zielordner, nichts muss gelöscht werden
    sub.mkdir(parents=True)
    (sub / "examples").symlink_to(outside, target_is_directory=True)   # Link auf einen Unterordner
    with pytest.raises(Bild3dError):
        web3d.vendor_into(ws, "q")
    assert _files_under(outside) == ["victim.txt"]


def test_datei_statt_ordner_im_weg_abgelehnt(tmp_path):
    (tmp_path / "f").write_text("datei")
    with pytest.raises(Bild3dError) as err:
        web3d.vendor_into(tmp_path, "f")
    assert err.value.code == "bild3d_bad_path"


def test_veraenderte_quelle_wird_nicht_ausgeliefert(tmp_path):
    fake = tmp_path / "vendor_fake"
    shutil.copytree(VENDOR, fake)
    (fake / "build" / "three.core.js").write_text("// manipuliert\n")
    ws = tmp_path / "ws"
    ws.mkdir()
    with pytest.raises(Bild3dError) as err:
        web3d.vendor_into(ws, "x", vendor_dir=fake)
    assert err.value.code == "bild3d_post_failed"
    assert _files_under(ws) == []                              # nichts angelegt, bevor die Quelle geprüft ist


def test_fehlende_quelldatei_ist_fehler(tmp_path):
    fake = tmp_path / "vendor_fake"
    shutil.copytree(VENDOR, fake)
    (fake / "LICENSE").unlink()
    ws = tmp_path / "ws"
    ws.mkdir()
    with pytest.raises(Bild3dError) as err:
        web3d.vendor_into(ws, "x", vendor_dir=fake)
    assert err.value.code == "bild3d_post_failed"


def test_manifest_mit_ausbruchspfad_wird_abgelehnt(tmp_path):
    fake = tmp_path / "vendor_fake"
    shutil.copytree(VENDOR, fake)
    manifest = json.loads((fake / "MANIFEST.json").read_text())
    manifest["files"]["../evil.js"] = "0" * 64
    (fake / "MANIFEST.json").write_text(json.dumps(manifest))
    with pytest.raises(Bild3dError) as err:
        web3d.load_manifest(fake)
    assert err.value.code == "bild3d_post_failed"


def test_workspace_ueber_symlink_erreichbar_ist_erlaubt(tmp_path):
    real = tmp_path / "real"
    real.mkdir()
    link = tmp_path / "wslink"
    link.symlink_to(real, target_is_directory=True)
    web3d.vendor_into(link, "s")
    assert (real / "s" / "vendor" / "three" / "build" / "three.module.js").is_file()


# ---------- Browser-Ladetest (ohne Netz) ----------

_PAGE = """<!doctype html><html><head><meta charset="utf-8">
{importmap}
</head><body><script type="module">
import * as THREE from 'three';
import {{ GLTFLoader }} from 'three/addons/loaders/GLTFLoader.js';
import {{ OrbitControls }} from 'three/addons/controls/OrbitControls.js';
import {{ DRACOLoader }} from 'three/addons/loaders/DRACOLoader.js';
import {{ MeshoptDecoder }} from 'three/addons/libs/meshopt_decoder.module.js';
import {{ EffectComposer }} from 'three/addons/postprocessing/EffectComposer.js';
import {{ RenderPass }} from 'three/addons/postprocessing/RenderPass.js';
import {{ UnrealBloomPass }} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {{ OutputPass }} from 'three/addons/postprocessing/OutputPass.js';
import * as BGU from 'three/addons/utils/BufferGeometryUtils.js';
window.result = (async () => {{
  const gltf = await new GLTFLoader().loadAsync('./model.glb');
  let tris = 0;
  gltf.scene.traverse(o => {{ if (o.isMesh) tris += o.geometry.attributes.position.count / 3; }});
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({{ canvas }});
  renderer.setSize(64, 64);
  const scene = new THREE.Scene(); scene.add(gltf.scene);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 10); camera.position.set(0.5, 0.5, 2);
  new OrbitControls(camera, canvas);
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(64, 64), 0.2, 0.2, 0.9));
  composer.addPass(new OutputPass());
  composer.render();
  return {{ revision: THREE.REVISION, tris, draco: typeof DRACOLoader, meshopt: typeof MeshoptDecoder.decodeGltfBuffer,
           bgu: typeof BGU.mergeGeometries, gl: !!renderer.getContext() }};
}})().catch(e => ({{ error: String(e && e.stack || e) }}));
</script></body></html>
"""


class _Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):  # noqa: D401
        pass


def test_browser_importmap_laedt_gltfloader_und_glb_ohne_netz(tmp_path):
    sync_api = pytest.importorskip("playwright.sync_api", reason="Python-Paket playwright fehlt – Browser-Ladetest übersprungen")
    ws = tmp_path / "ws"
    ws.mkdir()
    res = web3d.vendor_into(ws, "site")
    site = ws / "site"
    (site / "model.glb").write_bytes(tiny_glb())
    (site / "index.html").write_text(_PAGE.format(importmap=(site / "vendor/three/importmap.html").read_text()))

    handler = functools.partial(_Quiet, directory=str(site))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    external: list[str] = []
    try:
        with sync_api.sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
            except Exception as exc:   # noqa: BLE001 - Chromium fehlt/startet nicht: klar überspringen
                pytest.skip(f"Playwright-Chromium startet nicht ({exc.__class__.__name__}) – Browser-Ladetest übersprungen")
            try:
                page = browser.new_page()
                errors: list[str] = []
                page.on("pageerror", lambda e: errors.append(str(e)))

                def guard(route):
                    url = route.request.url
                    if url.startswith(f"http://127.0.0.1:{port}/") or url.startswith(("data:", "blob:")):
                        route.continue_()
                    else:
                        external.append(url)
                        route.abort()
                page.route("**/*", guard)
                page.goto(f"http://127.0.0.1:{port}/index.html")
                page.wait_for_function("window.result !== undefined", timeout=30000)
                out = page.evaluate("window.result")
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    assert not external, f"Netzzugriff nach außen: {external}"
    assert "error" not in out, out.get("error")
    assert not errors, errors
    assert out["revision"] == "184"
    assert out["tris"] == 1
    assert out["draco"] == "function" and out["meshopt"] == "function" and out["bgu"] == "function"
    assert out["gl"] is True
    assert res["count"] == len(EXPECTED)
