"""P3/P4/P5: Nachbearbeitung (`backend/mesh.py`) an erzeugten Test-GLBs und – wenn vorhanden – an der echten Hunyuan-Probe.

Bewusst ohne conftest.py: der Test braucht weder Datenbank noch HydraHive-Kern. Tests mit `node` oder Chromium werden mit
Begründung übersprungen, wenn es sie nicht gibt.
"""
from __future__ import annotations

import asyncio
import functools
import http.server
import json
import math
import os
import shutil
import struct
import sys
import threading
import zlib
from pathlib import Path

import pytest

MODULE_DIR = Path(__file__).resolve().parents[1]
if str(MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(MODULE_DIR))

from backend import mesh  # noqa: E402
from backend.errors import Bild3dError  # noqa: E402

HAS_NODE = shutil.which("node") is not None
needs_node = pytest.mark.skipif(not HAS_NODE, reason="node fehlt – gltfpack läuft nicht, Test übersprungen")
PROBE = Path(os.environ.get("BILD3D_PROBE_GLB", "")) if os.environ.get("BILD3D_PROBE_GLB") else \
    MODULE_DIR.parents[1] / "bild3d-probe" / "h21.glb"
THREE = Path("/opt/hydrahive2/frontend/node_modules/three")


def run(coro):
    return asyncio.run(coro)


# ---------- Test-GLB erzeugen ----------

def _png(size: int = 8) -> bytes:
    def chunk(kind: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)
    rows = b"".join(b"\x00" + b"".join(bytes((x * 30 % 256, y * 30 % 256, 128)) for x in range(size)) for y in range(size))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def make_sphere_glb(rings: int, segments: int, *, textured: bool = False, radii=(0.5, 1.5, 0.5),
                    offset=(3.0, 7.0, -2.0), normals: bool = False, as_root_transform: bool = False) -> bytes:
    """UV-Kugel (Ellipsoid) mit Indizes; Mitte bei `offset`. Optional UV + PNG-Textur + PBR-Material, optional Normalen."""
    pos, uv, idx = [], [], []
    for r in range(rings + 1):
        phi = math.pi * r / rings
        for s in range(segments + 1):
            th = 2 * math.pi * s / segments
            x, y, z = math.sin(phi) * math.cos(th), math.cos(phi), math.sin(phi) * math.sin(th)
            pos.append((x * radii[0], y * radii[1], z * radii[2]))
            uv.append((s / segments, r / rings))
    for r in range(rings):
        for s in range(segments):
            a, b = r * (segments + 1) + s, (r + 1) * (segments + 1) + s
            idx += [a, b, a + 1, a + 1, b, b + 1]
    if not as_root_transform:
        pos = [(x + offset[0], y + offset[1], z + offset[2]) for x, y, z in pos]
    parts: list[tuple[bytes, dict]] = []
    flat = [c for p in pos for c in p]
    parts.append((struct.pack(f"<{len(flat)}f", *flat), {"target": 34962}))
    attrs = {"POSITION": 0}
    accessors = [{"bufferView": 0, "componentType": 5126, "count": len(pos), "type": "VEC3",
                  "min": [min(p[i] for p in pos) for i in range(3)], "max": [max(p[i] for p in pos) for i in range(3)]}]
    if normals:
        nflat = []
        for x, y, z in pos:
            cx, cy, cz = (x - (0 if as_root_transform else offset[0])), (y - (0 if as_root_transform else offset[1])), \
                         (z - (0 if as_root_transform else offset[2]))
            n = math.sqrt(cx * cx + cy * cy + cz * cz) or 1
            nflat += [cx / n, cy / n, cz / n]
        parts.append((struct.pack(f"<{len(nflat)}f", *nflat), {"target": 34962}))
        attrs["NORMAL"] = len(accessors)
        accessors.append({"bufferView": len(parts) - 1, "componentType": 5126, "count": len(pos), "type": "VEC3"})
    if textured:
        uflat = [c for p in uv for c in p]
        parts.append((struct.pack(f"<{len(uflat)}f", *uflat), {"target": 34962}))
        attrs["TEXCOORD_0"] = len(accessors)
        accessors.append({"bufferView": len(parts) - 1, "componentType": 5126, "count": len(uv), "type": "VEC2"})
    parts.append((struct.pack(f"<{len(idx)}I", *idx), {"target": 34963}))
    accessors.append({"bufferView": len(parts) - 1, "componentType": 5125, "count": len(idx), "type": "SCALAR"})
    index_accessor = len(accessors) - 1
    png = _png() if textured else b""
    if textured:
        parts.append((png, {}))
    views, blob = [], b""
    for body, extra in parts:
        blob += b"\x00" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(body), **extra})
        blob += body
    prim = {"attributes": attrs, "indices": index_accessor, "mode": 4}
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
           "meshes": [{"primitives": [prim]}], "buffers": [{"byteLength": len(blob)}], "bufferViews": views,
           "accessors": accessors}
    if as_root_transform:
        doc["nodes"][0].update({"translation": list(offset), "scale": [2.0, 2.0, 2.0]})
    if textured:
        prim["material"] = 0
        doc["materials"] = [{"name": "pbr", "pbrMetallicRoughness": {
            "baseColorTexture": {"index": 0}, "metallicFactor": 0.25, "roughnessFactor": 0.75}}]
        doc["textures"] = [{"source": 0, "sampler": 0}]
        doc["samplers"] = [{"magFilter": 9729, "minFilter": 9729}]
        doc["images"] = [{"bufferView": len(views) - 1, "mimeType": "image/png"}]
    return mesh.write_glb(doc, blob)


def measured_box(glb: bytes) -> tuple[list[float], list[float]]:
    """Box am Ergebnis: aus dem JSON gelesen und mit allen Transformen (auch dem Wurzelknoten) verrechnet."""
    doc, _ = mesh.read_glb(glb)
    return mesh.world_box(doc)


def doc_of(glb: bytes) -> dict:
    return mesh.read_glb(glb)[0]


# ---------- Eckdaten und Eingabeprüfung ----------

def test_gltfpack_kopie_stimmt_mit_manifest():
    mesh.verify_gltfpack()
    manifest = json.loads((mesh.GLTFPACK_DIR / "MANIFEST.json").read_text())
    assert manifest["version"] == "1.3.0" and {"cli.js", "library.js", "library.wasm", "LICENSE.md"} <= set(manifest["files"])


def test_gltfpack_veraenderte_datei_wird_erkannt(tmp_path, monkeypatch):
    copy = tmp_path / "gp"
    shutil.copytree(mesh.GLTFPACK_DIR, copy)
    (copy / "library.js").write_text("// manipuliert\n")
    with pytest.raises(Bild3dError) as err:
        mesh.verify_gltfpack(copy)
    assert err.value.code == "bild3d_post_failed"


def test_dreiecke_und_box_eines_testmodells():
    glb = make_sphere_glb(20, 32)
    doc = doc_of(glb)
    assert mesh.count_triangles(doc) == 20 * 32 * 2
    lo, hi = mesh.world_box(doc)
    assert lo == pytest.approx([2.5, 5.5, -2.5], abs=1e-5) and hi == pytest.approx([3.5, 8.5, -1.5], abs=1e-5)


def test_box_verrechnet_knoten_transform():
    glb = make_sphere_glb(10, 12, as_root_transform=True)
    lo, hi = measured_box(glb)
    assert (hi[1] - lo[1]) == pytest.approx(6.0, abs=1e-5) and (lo[1] + hi[1]) / 2 == pytest.approx(7.0, abs=1e-5)


@pytest.mark.parametrize("kwargs", [
    {"max_triangles": 10}, {"max_triangles": 10**6}, {"max_triangles": True}, {"max_triangles": 5000, "height_m": 0},
    {"max_triangles": 5000, "height_m": -1}, {"max_triangles": 5000, "height_m": float("nan")},
    {"max_triangles": 5000, "timeout_s": 0},
])
def test_ungueltige_parameter(kwargs):
    args = {"max_triangles": 5000, "height_m": 1.0, "timeout_s": 30} | kwargs
    with pytest.raises(Bild3dError) as err:
        run(mesh.process(make_sphere_glb(8, 8), **args))
    assert err.value.code == "bild3d_bad_input"


@pytest.mark.parametrize("raw", [b"", b"nicht glb" * 10, make_sphere_glb(8, 8)[:-7]])
def test_kaputtes_glb_wird_abgelehnt(raw):
    with pytest.raises(Bild3dError) as err:
        run(mesh.process(raw, max_triangles=5000, height_m=1.0, timeout_s=30))
    assert err.value.code == "bild3d_post_failed"


def test_externe_dateien_werden_abgelehnt():
    glb = make_sphere_glb(8, 8)
    doc, blob = mesh.read_glb(glb)
    doc["buffers"][0]["uri"] = "../../../etc/passwd"
    with pytest.raises(Bild3dError) as err:
        run(mesh.process(mesh.write_glb(doc, blob), max_triangles=5000, height_m=1.0, timeout_s=30))
    assert err.value.code == "bild3d_post_failed"


def test_glb_ohne_geometrie_wird_abgelehnt():
    doc = {"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{}]}
    with pytest.raises(Bild3dError):
        run(mesh.process(mesh.write_glb(doc, None), max_triangles=5000, height_m=1.0, timeout_s=30))


# ---------- P6: node fehlt ----------

def test_ohne_node_bild3d_node_missing(monkeypatch):
    monkeypatch.setattr(mesh, "find_node", lambda: None)
    with pytest.raises(Bild3dError) as err:
        run(mesh.process(make_sphere_glb(8, 8), max_triangles=5000, height_m=1.0, timeout_s=30))
    assert err.value.code == "bild3d_node_missing"


def test_node_pfad_existiert_nicht_bild3d_node_missing(monkeypatch):
    monkeypatch.setattr(mesh, "find_node", lambda: "/nicht/vorhanden/node")
    with pytest.raises(Bild3dError) as err:
        run(mesh.process(make_sphere_glb(8, 8), max_triangles=5000, height_m=1.0, timeout_s=30))
    assert err.value.code == "bild3d_node_missing"


# ---------- P3: Ausrichten ----------

@needs_node
@pytest.mark.parametrize("height_m", [1.0, 2.5, 0.2])
def test_p3_ausrichtung_unterkante_mitte_hoehe_am_ergebnis_gemessen(height_m):
    raw = make_sphere_glb(60, 80)                  # Mitte (3, 7, -2), Höhe 3, weit weg vom Ursprung
    out, stats = run(mesh.process(raw, max_triangles=3000, height_m=height_m, timeout_s=60))
    lo, hi = measured_box(out)                     # aus dem Ergebnis gelesen, mit Wurzel-Transform verrechnet
    tol = height_m * 0.003                         # Quantisierung von gltfpack (14 Bit)
    assert lo[1] == pytest.approx(0.0, abs=tol)
    assert hi[1] - lo[1] == pytest.approx(height_m, abs=tol)
    assert (lo[0] + hi[0]) / 2 == pytest.approx(0.0, abs=tol)
    assert (lo[2] + hi[2]) / 2 == pytest.approx(0.0, abs=tol)
    assert stats["box"]["min"][1] == pytest.approx(0.0, abs=1e-9) and stats["box"]["max"][1] == pytest.approx(height_m)


@needs_node
def test_p3_wurzelknoten_traegt_transform_geometrie_bleibt():
    out, stats = run(mesh.process(make_sphere_glb(60, 80), max_triangles=3000, height_m=2.0, timeout_s=60))
    doc = doc_of(out)
    root = doc["nodes"][doc["scenes"][doc["scene"]]["nodes"][0]]
    assert root["name"] == mesh.ROOT_NAME and len(doc["scenes"][0]["nodes"]) == 1
    assert root["scale"][0] == root["scale"][1] == root["scale"][2] == pytest.approx(2.0 / 3.0, rel=0.01)   # einheitlich
    assert "mesh" not in root and root["children"]
    assert stats["scale"] == pytest.approx(root["scale"][0])


@needs_node
def test_p3_modell_mit_eigenem_knoten_transform_wird_richtig_ausgerichtet():
    out, _ = run(mesh.process(make_sphere_glb(60, 80, as_root_transform=True), max_triangles=3000, height_m=1.0, timeout_s=60))
    lo, hi = measured_box(out)
    assert lo[1] == pytest.approx(0.0, abs=0.003) and hi[1] == pytest.approx(1.0, abs=0.003)
    assert (lo[0] + hi[0]) / 2 == pytest.approx(0.0, abs=0.003)


# ---------- P4: Dreiecke, Textur, Material ----------

@needs_node
def test_p4_dreieckszahl_unter_ziel_und_normalen_ergaenzt():
    raw = make_sphere_glb(150, 200)                # 60 000 Dreiecke, keine Normalen
    out, stats = run(mesh.process(raw, max_triangles=10000, height_m=1.0, timeout_s=60))
    assert stats["triangles_in"] == 60000
    assert stats["triangles_out"] == mesh.count_triangles(doc_of(out)) <= 10000 * 1.05
    assert stats["triangles_out"] > 10000 * 0.3            # nicht sinnlos klein
    assert mesh.inspect_glb(out)["has_normals"] is True and stats["normals"] == "gltfpack"


@needs_node
def test_p4_textur_bleibt_eingebettet_und_pbr_material_bleibt():
    raw = make_sphere_glb(120, 160, textured=True)
    out, stats = run(mesh.process(raw, max_triangles=8000, height_m=1.0, timeout_s=60))
    doc, blob = mesh.read_glb(out)
    assert stats["triangles_out"] <= 8000 * 1.05
    assert len(doc["images"]) == 1 and "uri" not in doc["images"][0]            # eingebettet, kein externer Verweis
    view = doc["bufferViews"][doc["images"][0]["bufferView"]]
    assert doc["images"][0]["mimeType"] == "image/png"
    # die Bytes des Bildes im Ergebnis sind das PNG von vorher (unverändert eingebettet)
    start = view["byteOffset"]
    assert blob[start:start + 8] == b"\x89PNG\r\n\x1a\n" and view["byteLength"] == len(_png())
    mat = doc["materials"][0]
    pbr = mat["pbrMetallicRoughness"]
    assert pbr["baseColorTexture"]["index"] == 0
    assert pbr["metallicFactor"] == pytest.approx(0.25) and pbr["roughnessFactor"] == pytest.approx(0.75)
    prim = doc["meshes"][0]["primitives"][0]
    assert "TEXCOORD_0" in prim["attributes"] and prim["material"] == 0


@needs_node
def test_p4_unter_ziel_wird_nicht_vereinfacht():
    raw = make_sphere_glb(20, 30)                  # 1200 Dreiecke
    out, stats = run(mesh.process(raw, max_triangles=5000, height_m=1.0, timeout_s=60))
    assert stats["triangles_in"] == 1200
    assert 1100 <= stats["triangles_out"] <= 1200            # nur Entartete an den Polen fallen weg, keine Vereinfachung
    assert "-si" not in stats["gltfpack_args"]


@needs_node
def test_p4_zweiter_schaerferer_lauf_wenn_ziel_verfehlt(monkeypatch):
    monkeypatch.setattr(mesh, "FIRST_RATIO_FACTOR", 3.0)       # erster Lauf bewusst zu großzügig
    out, stats = run(mesh.process(make_sphere_glb(150, 200), max_triangles=6000, height_m=1.0, timeout_s=60))
    assert stats["attempts"] == 2 and "-sa" in stats["gltfpack_args"]
    assert stats["triangles_out"] <= 6000 * 1.05


@needs_node
def test_normalen_die_schon_da_sind_bleiben():
    raw = make_sphere_glb(40, 60, normals=True)
    out, stats = run(mesh.process(raw, max_triangles=2000, height_m=1.0, timeout_s=60))
    assert mesh.inspect_glb(out)["has_normals"] and stats["normals"] == "vorhanden"


# ---------- P5: gültiges GLB, kleiner, Zeitlimit ----------

@needs_node
def test_p5_glb_gueltig_und_kleiner_als_roh():
    raw = make_sphere_glb(150, 200)
    out, stats = run(mesh.process(raw, max_triangles=10000, height_m=1.0, timeout_s=60))
    magic, version, length = struct.unpack_from("<III", out, 0)
    assert magic == 0x46546C67 and version == 2 and length == len(out)
    assert struct.unpack_from("<I", out, 16)[0] == 0x4E4F534A                     # erster Block: JSON
    doc, blob = mesh.read_glb(out)
    assert blob is not None and "EXT_meshopt_compression" in doc["extensionsUsed"]   # Meshopt
    assert len(out) < len(raw) and stats["bytes_out"] == len(out) and stats["bytes_in"] == len(raw)
    mesh.check_glb(out)


@needs_node
def test_zeitlimit_wirkt():
    with pytest.raises(Bild3dError) as err:
        run(mesh.process(make_sphere_glb(150, 200), max_triangles=10000, height_m=1.0, timeout_s=0.01))
    assert err.value.code == "bild3d_timeout"


@needs_node
def test_arbeitsordner_wird_aufgeraeumt(tmp_path, monkeypatch):
    monkeypatch.setenv("TMPDIR", str(tmp_path))
    import tempfile
    monkeypatch.setattr(tempfile, "tempdir", None)
    run(mesh.process(make_sphere_glb(30, 40), max_triangles=1500, height_m=1.0, timeout_s=60))
    assert list(tmp_path.iterdir()) == []


# ---------- echte Probe (Hunyuan 2.1), nur wenn die Datei da ist ----------

@needs_node
@pytest.mark.skipif(not PROBE.is_file(), reason="Probe-GLB (Hunyuan 2.1, 7 MB) liegt nicht vor – nicht im Repo, Test übersprungen")
def test_echte_hunyuan_probe():
    raw = PROBE.read_bytes()
    out, stats = run(mesh.process(raw, max_triangles=20000, height_m=1.0, timeout_s=120))
    assert stats["triangles_in"] == 410598
    assert stats["triangles_out"] <= 20000 * 1.05
    assert stats["bytes_out"] < stats["bytes_in"] / 20
    lo, hi = measured_box(out)
    assert lo[1] == pytest.approx(0.0, abs=0.003) and hi[1] == pytest.approx(1.0, abs=0.003)
    assert (lo[0] + hi[0]) / 2 == pytest.approx(0.0, abs=0.005) and (lo[2] + hi[2]) / 2 == pytest.approx(0.0, abs=0.005)
    assert mesh.inspect_glb(out)["has_normals"]
    print("PROBE", {k: stats[k] for k in ("triangles_in", "triangles_out", "bytes_in", "bytes_out", "duration_s")}, lo, hi)


# ---------- P5: lädt in three.js (Chromium, ohne Netz) ----------

_PAGE = """<!doctype html><html><head><meta charset="utf-8">
<script type="importmap">{"imports":{"three":"/three/build/three.module.js","three/addons/":"/three/examples/jsm/"}}</script>
</head><body><script type="module">
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
window.result = (async () => {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.loadAsync('/model.glb');
  let tris = 0, normals = true, textured = false, pbr = false;
  gltf.scene.traverse(o => { if (o.isMesh) {
    tris += o.geometry.index.count / 3; normals = normals && !!o.geometry.attributes.normal;
    textured = textured || !!(o.material.map && o.material.map.image); pbr = pbr || o.material.isMeshStandardMaterial; } });
  gltf.scene.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(gltf.scene);
  const renderer = new THREE.WebGLRenderer({ antialias: false }); renderer.setSize(64, 64);
  const scene = new THREE.Scene(); scene.add(gltf.scene, new THREE.AmbientLight(0xffffff, 1));
  const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100); cam.position.set(0, 1, 3); cam.lookAt(0, 0.5, 0);
  renderer.render(scene, cam);
  return { tris, normals, textured, pbr, min: box.min.toArray(), max: box.max.toArray(), gl: !!renderer.getContext() };
})().catch(e => ({ error: String(e && e.stack || e) }));
</script></body></html>
"""


class _Handler(http.server.SimpleHTTPRequestHandler):
    site: Path

    def translate_path(self, path):  # noqa: D102
        rel = path.split("?", 1)[0].lstrip("/")
        if rel.startswith("three/"):
            return str(THREE / rel[len("three/"):])
        return str(self.site / rel)

    def log_message(self, *args):
        pass


@needs_node
def test_p5_ergebnis_laedt_in_threejs_ohne_netz(tmp_path):
    sync_api = pytest.importorskip("playwright.sync_api", reason="Python-Paket playwright fehlt – Browser-Test übersprungen")
    if not (THREE / "build" / "three.module.js").is_file():
        pytest.skip("three.js liegt nicht unter /opt/hydrahive2/frontend/node_modules/three – Browser-Test übersprungen")
    out, stats = run(mesh.process(make_sphere_glb(120, 160, textured=True), max_triangles=8000, height_m=1.5, timeout_s=60))
    site = tmp_path / "site"
    site.mkdir()
    (site / "model.glb").write_bytes(out)
    (site / "index.html").write_text(_PAGE)
    handler = type("H", (_Handler,), {"site": site})
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    threading.Thread(target=server.serve_forever, daemon=True).start()
    external: list[str] = []
    errors: list[str] = []
    try:
        with sync_api.sync_playwright() as pw:
            try:
                browser = pw.chromium.launch(args=["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
            except Exception as exc:   # noqa: BLE001
                pytest.skip(f"Playwright-Chromium startet nicht ({exc.__class__.__name__}) – Browser-Test übersprungen")
            try:
                page = browser.new_page()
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
                page.wait_for_function("window.result !== undefined", timeout=45000)
                res = page.evaluate("window.result")
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    assert not external and not errors, (external, errors)
    assert "error" not in res, res.get("error")
    assert res["tris"] == stats["triangles_out"] <= 8000 * 1.05
    assert res["normals"] and res["textured"] and res["pbr"] and res["gl"]
    # Höhe und Unterkante in three.js gemessen (Wurzel-Transform eingerechnet)
    assert res["min"][1] == pytest.approx(0.0, abs=0.005) and res["max"][1] == pytest.approx(1.5, abs=0.005)
    assert (res["min"][0] + res["max"][0]) / 2 == pytest.approx(0.0, abs=0.005)
    assert (res["min"][2] + res["max"][2]) / 2 == pytest.approx(0.0, abs=0.005)
