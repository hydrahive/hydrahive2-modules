"""S2a Teil 1: reiner Rechenkern von `backend/printcolor` (GLB lesen, Farben, k-means/Palette, Inselglättung).

Kein 3MF, kein Werkzeug (Teil 2). `node`-Tests werden mit Begründung übersprungen, wenn `node` fehlt.
"""
from __future__ import annotations

import math
import random
import shutil
import struct
import sys
import time
import zlib
from pathlib import Path

import pytest

MODULE_DIR = Path(__file__).resolve().parents[1]
if str(MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(MODULE_DIR))

from backend.printcolor import colors, glb_read, islands  # noqa: E402
from backend import mesh as mesh_mod  # noqa: E402

HAS_NODE = shutil.which("node") is not None
needs_node = pytest.mark.skipif(not HAS_NODE, reason="node fehlt – gltfpack läuft nicht, Test übersprungen")


# ---------- Test-GLB: Würfel mit 3-Farben-Textur ----------

def _png_bands(size: int = 24) -> bytes:
    """PNG `size`×`size`: 3 waagrechte Farbbänder (rot, grün, blau)."""
    def chunk(kind: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)

    bands = [(220, 20, 20), (20, 200, 20), (20, 20, 220)]
    rows = b""
    for y in range(size):
        band = bands[min(y * 3 // size, 2)]
        rows += b"\x00" + bytes(band) * size
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))


def make_textured_cube_glb() -> bytes:
    """Würfel (8 Ecken, 12 Dreiecke, geteilte UV je Seite) mit der 3-Farbband-Textur."""
    # 6 Seiten je 4 Ecken (nicht geteilt, damit jede Seite eigene UV hat)
    faces = [
        ((-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)),      # +Z (rot-Band, v klein)
        ((1, -1, -1), (-1, -1, -1), (-1, 1, -1), (1, 1, -1)),  # -Z
        ((-1, -1, -1), (-1, -1, 1), (-1, 1, 1), (-1, 1, -1)),  # -X
        ((1, -1, 1), (1, -1, -1), (1, 1, -1), (1, 1, 1)),      # +X (blau-Band, v groß)
        ((-1, 1, 1), (1, 1, 1), (1, 1, -1), (-1, 1, -1)),      # +Y (grün-Band, v mitte)
        ((-1, -1, -1), (1, -1, -1), (1, -1, 1), (-1, -1, 1)),  # -Y
    ]
    uv_per_face = [(0.5, 0.05), (0.5, 0.95), (0.5, 0.95), (0.5, 0.95), (0.5, 0.5), (0.5, 0.95)]
    pos: list[tuple[float, float, float]] = []
    uv: list[tuple[float, float]] = []
    idx: list[int] = []
    for face, center_v in zip(faces, uv_per_face):
        base = len(pos)
        for corner in face:
            pos.append(corner)
            uv.append(center_v)       # ganze Seite liegt in einem engen Farbband -> eindeutige Dreiecksfarbe
        idx += [base, base + 1, base + 2, base, base + 2, base + 3]

    flat_pos = [c for p in pos for c in p]
    flat_uv = [c for p in uv for c in p]
    parts = [(struct.pack(f"<{len(flat_pos)}f", *flat_pos), {"target": 34962}),
             (struct.pack(f"<{len(flat_uv)}f", *flat_uv), {"target": 34962}),
             (struct.pack(f"<{len(idx)}I", *idx), {"target": 34963})]
    png = _png_bands()
    parts.append((png, {}))
    views, blob = [], b""
    for body, extra in parts:
        blob += b"\x00" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(body), **extra})
        blob += body
    accessors = [
        {"bufferView": 0, "componentType": 5126, "count": len(pos), "type": "VEC3",
         "min": [min(p[i] for p in pos) for i in range(3)], "max": [max(p[i] for p in pos) for i in range(3)]},
        {"bufferView": 1, "componentType": 5126, "count": len(uv), "type": "VEC2"},
        {"bufferView": 2, "componentType": 5125, "count": len(idx), "type": "SCALAR"},
    ]
    doc = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "TEXCOORD_0": 1}, "indices": 2, "mode": 4, "material": 0}]}],
        "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}],
        "textures": [{"source": 0}], "images": [{"bufferView": 3, "mimeType": "image/png"}],
        "buffers": [{"byteLength": len(blob)}], "bufferViews": views, "accessors": accessors,
    }
    return mesh_mod.write_glb(doc, blob)


class _FakeMesh:
    """Mesh mit denselben Feldern wie `glb_read.Mesh`, ohne über ein GLB zu gehen (für reine Clustering-Tests)."""

    def __init__(self, positions, triangles, uv):
        self.positions = positions
        self.triangles = triangles
        self.uv = uv


def _band_image(width: int = 24, height: int = 24):
    from PIL import Image
    img = Image.new("RGB", (width, height))
    bands = [(220, 20, 20), (20, 200, 20), (20, 20, 220)]
    for y in range(height):
        band = bands[min(y * 3 // height, 2)]
        for x in range(width):
            img.putpixel((x, y), band)
    return img


# ---------- 1. glb_read: unpack + read_mesh ----------

@needs_node
def test_unpack_entpackt_unkomprimiert_und_read_mesh_liest_cube(tmp_path):
    glb = make_textured_cube_glb()
    in_path = tmp_path / "in.glb"
    in_path.write_bytes(glb)
    out = glb_read.unpack(in_path, tmp_path)
    assert out.is_file()
    assert out.stat().st_size > 0
    mesh = glb_read.read_mesh(out)
    assert len(mesh.triangles) == 12
    assert len(mesh.positions) == len(mesh.uv)
    assert mesh.image is not None
    assert mesh.image.size[0] > 0


@needs_node
def test_unpack_ohne_cc_ist_unkomprimiert_und_lesbar_ohne_decoder(tmp_path):
    """`-noq` ohne `-cc`: Ergebnis-GLB ist größer (keine Meshopt-Kompression) und mit reinem struct lesbar."""
    glb = make_textured_cube_glb()
    in_path = tmp_path / "in.glb"
    in_path.write_bytes(glb)
    out = glb_read.unpack(in_path, tmp_path)
    doc, binary = mesh_mod.read_glb(out.read_bytes())
    acc = doc["accessors"][doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"]]
    assert acc["componentType"] == 5126           # FLOAT, keine Quantisierung
    assert "extensions" not in doc["meshes"][0]["primitives"][0]      # keine Meshopt-Compression-Extension


def test_read_mesh_fuegt_mehrere_primitive_zusammen(tmp_path):
    """Zwei Primitive in der Szene werden zu einem Mesh zusammengefügt (ohne gltfpack nötig)."""
    pos_a = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]
    pos_b = [(2.0, 0.0, 0.0), (3.0, 0.0, 0.0), (2.0, 1.0, 0.0)]
    uv = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0)]
    flat_pos_a = [c for p in pos_a for c in p]
    flat_pos_b = [c for p in pos_b for c in p]
    flat_uv = [c for p in uv for c in p]
    idx = [0, 1, 2]
    parts = [(struct.pack(f"<{len(flat_pos_a)}f", *flat_pos_a), {}),
             (struct.pack(f"<{len(flat_pos_b)}f", *flat_pos_b), {}),
             (struct.pack(f"<{len(flat_uv)}f", *flat_uv), {}),
             (struct.pack(f"<{len(idx)}I", *idx), {})]
    views, blob = [], b""
    for body, extra in parts:
        blob += b"\x00" * (-len(blob) % 4)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(body), **extra})
        blob += body
    accessors = [
        {"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3"},
        {"bufferView": 1, "componentType": 5126, "count": 3, "type": "VEC3"},
        {"bufferView": 2, "componentType": 5126, "count": 3, "type": "VEC2"},
        {"bufferView": 3, "componentType": 5125, "count": 3, "type": "SCALAR"},
    ]
    doc = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [
            {"attributes": {"POSITION": 0, "TEXCOORD_0": 2}, "indices": 3, "mode": 4},
            {"attributes": {"POSITION": 1, "TEXCOORD_0": 2}, "indices": 3, "mode": 4},
        ]}],
        "buffers": [{"byteLength": len(blob)}], "bufferViews": views, "accessors": accessors,
    }
    glb = mesh_mod.write_glb(doc, blob)
    path = tmp_path / "two_prims.glb"
    path.write_bytes(glb)
    result = glb_read.read_mesh(path)
    assert len(result.triangles) == 2
    assert len(result.positions) == 6


# ---------- 2. colors: Lab, tri_colors, kmeans, Palette ----------

def test_lab_rundlauf():
    for rgb in [(0.0, 0.0, 0.0), (255.0, 255.0, 255.0), (128.0, 64.0, 200.0), (10.0, 200.0, 30.0), (255.0, 0.0, 0.0)]:
        lab = colors.srgb_to_lab(rgb)
        back = colors.lab_to_srgb(lab)
        assert back == pytest.approx(rgb, abs=0.5)


def test_tri_colors_liest_farbe_aus_bild():
    pos = [(0.0, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 1.0, 0.0)]
    uv = [(0.0, 0.05), (1.0, 0.05), (0.0, 0.05)]      # alles im roten Band (y klein -> v klein -> Bild oben)
    tris = [(0, 1, 2)]
    fake_mesh = _FakeMesh(pos, tris, uv)
    image = _band_image()
    cols = colors.tri_colors(fake_mesh, image)
    assert len(cols) == 1
    r, g, b = cols[0]
    assert r > g and r > b          # überwiegend rot


def test_tri_colors_ohne_bild_ist_grau():
    fake_mesh = _FakeMesh([(0, 0, 0), (1, 0, 0), (0, 1, 0)], [(0, 1, 2)], [(0, 0), (0, 0), (0, 0)])
    cols = colors.tri_colors(fake_mesh, None)
    assert cols == [(128.0, 128.0, 128.0)]


def test_kmeans_findet_drei_cluster():
    rng = random.Random(7)
    red = [(220 + rng.uniform(-5, 5), 20 + rng.uniform(-5, 5), 20 + rng.uniform(-5, 5)) for _ in range(20)]
    green = [(20 + rng.uniform(-5, 5), 200 + rng.uniform(-5, 5), 20 + rng.uniform(-5, 5)) for _ in range(20)]
    blue = [(20 + rng.uniform(-5, 5), 20 + rng.uniform(-5, 5), 220 + rng.uniform(-5, 5)) for _ in range(20)]
    cols = red + green + blue
    labels, centers = colors.kmeans_lab(cols, k=3, seed=1)
    assert len(centers) == 3
    assert len(set(labels[:20])) == 1
    assert len(set(labels[20:40])) == 1
    assert len(set(labels[40:60])) == 1
    assert len({labels[0], labels[20], labels[40]}) == 3   # drei verschiedene Cluster


def test_kmeans_k_groesser_als_farben_entfernt_leere_cluster():
    cols = [(220.0, 20.0, 20.0)] * 5 + [(20.0, 200.0, 20.0)] * 5     # nur 2 echte Farben
    labels, centers = colors.kmeans_lab(cols, k=10, seed=1)
    assert len(centers) <= 2                 # leere Cluster entfernt, nie mehr Zentren als Farbgruppen
    assert len(set(labels)) == len(centers)


def test_map_palette_findet_naechste_farbe():
    palette = ["#ff0000", "#00ff00", "#0000ff"]
    cols = [(230.0, 10.0, 10.0), (10.0, 230.0, 10.0), (10.0, 10.0, 230.0)]
    idxs = colors.map_palette(cols, palette)
    assert idxs == [0, 1, 2]


def test_kmeans_laufzeit_30k_dreiecke_unter_10s():
    rng = random.Random(3)
    palette_colors = [(220.0, 20.0, 20.0), (20.0, 200.0, 20.0), (20.0, 20.0, 220.0), (200.0, 200.0, 20.0)]
    cols = [tuple(c + rng.uniform(-8, 8) for c in palette_colors[i % 4]) for i in range(30000)]
    t0 = time.monotonic()
    labels, centers = colors.kmeans_lab(cols, k=4, seed=1)
    duration = time.monotonic() - t0
    assert duration < 10.0, f"kmeans_lab auf 30k Dreiecken dauerte {duration:.2f}s"
    assert len(centers) <= 4


# ---------- 3. islands: Glättung ----------

def _strip_triangles(n: int) -> list[tuple[int, int, int]]:
    """Kette von `n` Dreiecken, jedes teilt genau eine Kante mit dem nächsten."""
    return [(i, i + 1, i + 2) for i in range(n)]


def test_smooth_entfernt_kleine_insel():
    tris = _strip_triangles(6)
    labels = [0, 0, 1, 0, 0, 0]       # Dreieck 2 ist eine einsame Insel der Farbe 1
    areas = [1.0] * 6
    out = islands.smooth(tris, labels, areas, min_area=1.5)
    assert out[2] == 0
    assert out.count(0) == 6


def test_smooth_laesst_grosse_flaeche_unberuehrt():
    tris = _strip_triangles(10)
    labels = [0, 0, 0, 0, 0, 1, 1, 1, 1, 1]      # zwei gleich große Flächen (je 5 Dreiecke)
    areas = [1.0] * 10
    out = islands.smooth(tris, labels, areas, min_area=1.5)
    assert out == labels                          # beide Flächen sind groß genug: bleiben unverändert


def test_smooth_waehlt_nachbar_mit_laengster_gemeinsamer_kante():
    """Insel mit zwei Nachbarfarben: die mit mehr gemeinsamen Kanten gewinnt."""
    # Dreieck 2 (Farbe 2) grenzt an zwei Dreiecke der Farbe 0 (links und rechts) und eines der Farbe 1
    tris = [(0, 1, 2), (1, 2, 3), (2, 3, 4), (3, 4, 5), (4, 5, 6)]
    labels = [0, 0, 2, 0, 1]
    areas = [1.0] * 5
    out = islands.smooth(tris, labels, areas, min_area=1.5)
    assert out[2] == 0          # Farbe 0 grenzt an zwei Kanten der Insel, Farbe 1 nur an eine


def test_smooth_nur_eine_runde_ketteneffekt():
    """Eine Kette aus drei winzigen Inseln liegt zwischen zwei großen Flächen: die *mittlere* Insel darf nicht über
    zwei Sprünge hinweg an eine der großen Flächen gehen (das wäre ein Ketten-Effekt über mehr als einen Nachbarschritt)
    – sie bekommt nur die ursprüngliche Farbe einer ihrer direkten (ebenfalls winzigen) Nachbarinseln. Die großen
    Flächen an beiden Enden bleiben in jedem Fall erhalten (werden höchstens größer, nie aufgefressen)."""
    tris = _strip_triangles(11)
    # große Fläche 0 (4) -- Insel 1 -- Insel 2 -- Insel 3 -- große Fläche 9 (4)
    labels = [0, 0, 0, 0, 1, 2, 3, 9, 9, 9, 9]
    areas = [1.0] * 11
    out = islands.smooth(tris, labels, areas, min_area=1.5)
    assert out[5] in (1, 3)                   # mittlere Insel: nur direkter Nachbar, nie die ferne große Fläche
    assert out.count(0) >= 4                  # große Fläche 0 bleibt vollständig erhalten
    assert out.count(9) >= 4                  # große Fläche 9 bleibt vollständig erhalten


def test_smooth_leere_eingabe():
    assert islands.smooth([], [], [], min_area=1.0) == []
