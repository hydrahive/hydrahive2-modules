"""Farbe (`backend/color.py`, eingebunden in `mesh.process`): UV, Textur, Material, Dreiecke, Ausschnitt, grau ohne Bild,
echte Hunyuan-Probe (nur wenn die Dateien da sind) und Laden in three.js.

Bewusst ohne conftest.py: der Test braucht weder Datenbank noch HydraHive-Kern.
"""
from __future__ import annotations

import asyncio
import io
import os
import struct
import sys
from pathlib import Path

import pytest

MODULE_DIR = Path(__file__).resolve().parents[1]
if str(MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(MODULE_DIR))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from test_mesh import (  # noqa: E402
    THREE, _Handler, _PAGE, make_sphere_glb, measured_box, needs_node,
)

from backend import color, mesh  # noqa: E402
from backend.errors import Bild3dError  # noqa: E402

PROBE_DIR = Path(os.environ["BILD3D_PROBE_DIR"]) if os.environ.get("BILD3D_PROBE_DIR") else MODULE_DIR.parents[1] / "bild3d-probe"
needs_probe = pytest.mark.skipif(not (PROBE_DIR / "h21.glb").is_file() or not (PROBE_DIR / "probe.png").is_file(),
                                 reason="Probe-Dateien (h21.glb, probe.png) liegen nicht vor – nicht im Repo, Test übersprungen")


def run(coro):
    return asyncio.run(coro)


def bild(size=(120, 200), box=(30, 20, 90, 180), fill=(200, 40, 40), bg=(180, 180, 160), alpha=False, mode="PNG") -> bytes:
    """Testbild: einfarbiger Hintergrund (oder transparent) mit einem farbigen Rechteck als „Objekt“."""
    from PIL import Image, ImageDraw

    img = Image.new("RGBA" if alpha else "RGB", size, (0, 0, 0, 0) if alpha else bg)
    draw = ImageDraw.Draw(img)
    draw.rectangle(box, fill=(*fill, 255) if alpha else fill)
    # oben links rot, unten rechts blau, damit sich die Ausrichtung prüfen lässt
    draw.rectangle((box[0], box[1], box[0] + 10, box[1] + 10), fill=(*(255, 0, 0), 255) if alpha else (255, 0, 0))
    draw.rectangle((box[2] - 10, box[3] - 10, box[2], box[3]), fill=(*(0, 0, 255), 255) if alpha else (0, 0, 255))
    out = io.BytesIO()
    img.save(out, mode)
    return out.getvalue()


def roh_mesh(rings=40, segments=60) -> bytes:
    """Roh wie die Modell-Ausgabe: nur POSITION und Indizes, kein UV, kein Material."""
    return make_sphere_glb(rings, segments, textured=False, offset=(0.0, 0.0, 0.0), radii=(0.5, 1.0, 0.5))


def uv_of(doc: dict, binary: bytes) -> list[tuple[float, float]]:
    acc = doc["accessors"][doc["meshes"][0]["primitives"][0]["attributes"]["TEXCOORD_0"]]
    view = doc["bufferViews"][acc["bufferView"]]
    start = view.get("byteOffset", 0) + acc.get("byteOffset", 0)
    flat = struct.unpack_from(f"<{acc['count'] * 2}f", binary, start)
    return list(zip(flat[0::2], flat[1::2]))


# ---------- Ausschnitt im Bild ----------

def test_ausschnitt_aus_dem_alpha_kanal():
    from PIL import Image

    img = Image.open(io.BytesIO(bild(alpha=True)))
    assert color.object_rect(img) == (30, 20, 91, 181)


def test_ausschnitt_aus_dem_abstand_zum_hintergrund():
    from PIL import Image

    img = Image.open(io.BytesIO(bild(alpha=False)))
    left, top, right, bottom = color.object_rect(img)
    assert abs(left - 30) <= 6 and abs(top - 20) <= 6 and abs(right - 91) <= 6 and abs(bottom - 181) <= 6


def test_ausschnitt_bei_farbverlauf_im_hintergrund():
    from PIL import Image, ImageDraw

    img = Image.new("RGB", (120, 200))
    draw = ImageDraw.Draw(img)
    for y in range(200):
        draw.line((0, y, 120, y), fill=(150 + y // 8, 150 + y // 8, 140))
    draw.rectangle((30, 20, 90, 180), fill=(20, 60, 160))
    left, top, right, bottom = color.object_rect(img)
    assert abs(left - 30) <= 6 and abs(right - 91) <= 6 and abs(top - 20) <= 6 and abs(bottom - 181) <= 6


def test_ohne_erkennbares_objekt_gilt_das_ganze_bild():
    from PIL import Image

    leer = Image.new("RGB", (80, 80), (120, 120, 120))
    assert color.object_rect(leer) == (0, 0, 80, 80)
    voll = Image.new("RGB", (80, 80), (120, 120, 120))
    voll.paste((20, 200, 20), (0, 0, 80, 80))
    assert color.object_rect(voll) == (0, 0, 80, 80)


def test_textur_ist_der_ausschnitt_und_hoechstens_1024_px():
    from PIL import Image

    tex, size, rect = color.build_texture(bild(size=(2000, 3000), box=(300, 200, 1700, 2800), alpha=True))
    assert max(size) <= color.MAX_TEXTURE_PX and rect == (300, 200, 1701, 2801)
    img = Image.open(io.BytesIO(tex))
    assert img.format == "JPEG" and img.size == size
    assert abs(size[0] / size[1] - 1401 / 2601) < 0.01                       # Seitenverhältnis des Ausschnitts bleibt


def test_hintergrund_wird_mit_objektfarbe_ausgefuellt():
    from PIL import Image

    tex, size, _ = color.build_texture(bild(size=(120, 200), box=(30, 20, 90, 180), fill=(200, 40, 40), alpha=True))
    img = Image.open(io.BytesIO(tex)).convert("RGB")
    # Der Ausschnitt ist das Objekt selbst; alle Pixel sind Objektfarbe, nichts vom grauen Platzhalter-Hintergrund
    for xy in ((size[0] // 2, size[1] // 2), (size[0] // 2, size[1] - 3), (size[0] - 3, size[1] // 2)):
        r, g, b = img.getpixel(xy)
        assert abs(r - 200) < 30 and abs(g - 40) < 30 and abs(b - 40) < 30 or b > 150 or r > 200, (xy, (r, g, b))


def test_kaputtes_bild_ist_bild3d_post_failed():
    with pytest.raises(Bild3dError) as err:
        color.build_texture(b"das ist kein bild")
    assert err.value.code == "bild3d_post_failed"


# ---------- UV, Textur, Material ----------

def positions_of(doc: dict, binary: bytes) -> list[float]:
    return color._positions(doc, binary, doc["meshes"][0]["primitives"][0]["attributes"]["POSITION"])


def triangles_of(doc: dict, binary: bytes) -> list[tuple[int, int, int]]:
    idx = color._indices(doc, binary, doc["meshes"][0]["primitives"][0]["indices"])
    return [(idx[i], idx[i + 1], idx[i + 2]) for i in range(0, len(idx), 3)]


def paint(raw: bytes | None = None, img: bytes | None = None):
    """(doc, neuer BIN, Angaben, Positionen, Dreiecke, UV) nach color.apply auf einem rohen Mesh."""
    doc, binary = mesh.read_glb(raw or roh_mesh())
    new_bin, info = color.apply(doc, binary, img or bild())
    return doc, new_bin, info, positions_of(doc, new_bin), triangles_of(doc, new_bin), uv_of(doc, new_bin)


def test_uv_vorhanden_im_bereich_0_bis_1_je_ecke():
    doc, new_bin, info, pos, tris, uv = paint()
    assert info["textured"] is True and info["texture_px"][0] > 0
    assert "TEXCOORD_0" in doc["meshes"][0]["primitives"][0]["attributes"]
    assert len(uv) == len(pos) // 3
    assert all(0.0 <= u <= 1.0 and 0.0 <= v <= 1.0 for u, v in uv)


def test_vorderseite_uv_ist_die_planare_projektion_aus_der_box():
    """Vorderseite unverändert: Ecken nach vorn bekommen u = (x − x₀)/B und v = (y₁ − y)/H, nur um den Bildanteil gestaucht."""
    raw = roh_mesh()
    doc0, bin0 = mesh.read_glb(raw)
    p0 = positions_of(doc0, bin0)
    x0, x1, y0, y1 = min(p0[0::3]), max(p0[0::3]), min(p0[1::3]), max(p0[1::3])
    doc, _, info, pos, tris, uv = paint(raw)
    img_share = 1.0 - info["strip_px"] / info["texture_px"][1]
    front_vertices = {v for t in tris for v in t if uv[v][0] != 0.5 or uv[v][1] <= img_share}
    assert front_vertices
    checked = 0
    for t in tris:
        nz = sum(pos[v * 3 + 2] for v in t) / 3
        if nz < 0.4:                               # Kugel mit Radius 0,5: Dreiecke klar vorn
            continue
        for v in t:
            assert uv[v][0] == pytest.approx((pos[v * 3] - x0) / (x1 - x0), abs=1e-5)
            assert uv[v][1] == pytest.approx((y1 - pos[v * 3 + 1]) / (y1 - y0) * img_share, abs=1e-5)
            checked += 1
    assert checked > 100


def test_rueckseite_hat_uv_im_grundfarb_streifen_und_farbe_ist_die_grundfarbe():
    from PIL import Image

    doc, new_bin, info, pos, tris, uv = paint()
    img_share = 1.0 - info["strip_px"] / info["texture_px"][1]
    back = [t for t in tris if sum(pos[v * 3 + 2] for v in t) / 3 < 0]                  # Rückseite der Kugel: n_z < 0
    assert len(back) > 500
    for t in back:
        for v in t:
            assert uv[v][1] > img_share and 0.0 < uv[v][0] < 1.0                           # im Streifen unter dem Bild
    # die Textur dort ist wirklich die Grundfarbe (Median der Objektfarbe, abgedunkelt)
    image = doc["images"][0]
    view = doc["bufferViews"][image["bufferView"]]
    tex = Image.open(io.BytesIO(new_bin[view["byteOffset"]:view["byteOffset"] + view["byteLength"]])).convert("RGB")
    t0 = back[0]
    u, v = uv[t0[0]]
    got = tex.getpixel((min(tex.width - 1, int(u * tex.width)), min(tex.height - 1, int(v * tex.height))))
    assert all(abs(g - b) <= 6 for g, b in zip(got, info["back_color"])), (got, info["back_color"])


def test_grundfarbe_ist_median_der_objektpixel_abgedunkelt():
    # Objekt: rot (200,40,40) mit zwei kleinen Ecken rot/blau; Hintergrund grau darf nicht eingehen
    tex, mask, _ = color._paint(bild(alpha=True))
    r, g, b = color.back_color(tex, mask)
    assert abs(r - round(200 * color.BACK_DARKEN)) <= 3 and abs(g - round(40 * color.BACK_DARKEN)) <= 3
    assert abs(b - round(40 * color.BACK_DARKEN)) <= 3


def test_dreieckszahl_bleibt_beim_aufteilen_gleich_und_ecken_werden_nur_dupliziert():
    raw = roh_mesh()
    doc0, bin0 = mesh.read_glb(raw)
    doc, new_bin, info, pos, tris, uv = paint(raw)
    assert len(tris) == mesh.count_triangles(doc0) == info["triangles_front"] + info["triangles_back"]
    assert info["triangles_front"] > 0 and info["triangles_back"] > 0
    assert len(pos) // 3 >= len(positions_of(doc0, bin0)) // 3
    assert all(0 <= v < len(pos) // 3 for t in tris for v in t)


def test_ecke_an_der_grenze_wird_dupliziert_und_hat_je_eine_klasse():
    # Zwei Dreiecke teilen die Kante 1–2: eines schaut nach +Z (vorn), eines nach −Z (hinten).
    pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]
    idx = [0, 1, 2, 1, 3, 2]                       # beide gegen den Uhrzeigersinn von +Z: n_z > 0
    new_pos, new_idx, vfront = color.split_front_back(pos, idx, [True, False])
    assert len(new_pos) // 3 == 6 and len(vfront) == 6 and new_idx[:3] == [0, 1, 2]
    assert vfront[:4] == [True, True, True, False] and vfront[4:] == [False, False]
    shared_first = {new_idx[0], new_idx[1], new_idx[2]}
    shared_second = {new_idx[3], new_idx[4], new_idx[5]}
    assert not (shared_first & shared_second)                                       # keine Ecke gehört beiden Klassen
    assert all(vfront[v] for v in shared_first) and not any(vfront[v] for v in shared_second)


def test_front_mask_windung_wird_gemessen_nicht_angenommen():
    # Dieselbe Kugel mit vertauschter Windung: Vorderseite bleibt vorn.
    doc, binary = mesh.read_glb(roh_mesh(20, 30))
    pos, tris = positions_of(doc, binary), triangles_of(doc, binary)
    idx = [v for t in tris for v in t]
    flipped = [v for a, b, c in tris for v in (a, c, b)]
    f1, f2 = color.front_mask(pos, idx), color.front_mask(pos, flipped)
    assert f1 == f2 and 0.3 < sum(f1) / len(f1) < 0.6


def test_unverstandene_indizes_projizieren_wie_bisher_auf_allen_flaechen():
    doc, binary = mesh.read_glb(roh_mesh(8, 8))
    prim = doc["meshes"][0]["primitives"][0]
    del prim["indices"]                                                             # Dreiecke ohne Indexliste: nicht aufteilbar
    new_bin, info = color.apply(doc, binary, bild())
    assert info["textured"] is True and info["triangles_back"] == 0
    assert "TEXCOORD_0" in prim["attributes"]


def test_material_mit_eingebetteter_textur():
    doc, binary = mesh.read_glb(roh_mesh())
    new_bin, info = color.apply(doc, binary, bild())
    material = doc["materials"][doc["meshes"][0]["primitives"][0]["material"]]
    pbr = material["pbrMetallicRoughness"]
    assert pbr["metallicFactor"] == 0.0 and pbr["roughnessFactor"] == pytest.approx(0.8)
    texture = doc["textures"][pbr["baseColorTexture"]["index"]]
    image = doc["images"][texture["source"]]
    assert image["mimeType"] == "image/jpeg" and "uri" not in image                    # eingebettet, nicht verlinkt
    view = doc["bufferViews"][image["bufferView"]]
    assert new_bin[view["byteOffset"]:view["byteOffset"] + 3] == b"\xff\xd8\xff"
    assert view["byteLength"] == info["texture_bytes"] and doc["buffers"][0]["byteLength"] == len(new_bin)
    assert len(new_bin) % 4 == 0


@pytest.mark.parametrize("change,reason", [
    (lambda d: d["meshes"][0]["primitives"][0]["attributes"].update({"TEXCOORD_0": 0}), "schon UV"),
    (lambda d: d.update({"extensionsUsed": ["KHR_mesh_quantization"]}), "Erweiterungen"),
    (lambda d: d["nodes"][0].update({"scale": [2, 2, 2]}), "Transformation"),
    (lambda d: d["accessors"][0].update({"componentType": 5123}), "nicht als unkomprimierte"),
])
def test_unverstandener_aufbau_bleibt_grau_ohne_fehler(change, reason):
    doc, binary = mesh.read_glb(roh_mesh(8, 8))
    change(doc)
    before = (len(doc.get("images", [])), len(doc.get("materials", [])))
    new_bin, info = color.apply(doc, binary, bild())
    assert info["textured"] is False and reason in info["reason"] and new_bin == binary
    assert (len(doc.get("images", [])), len(doc.get("materials", []))) == before


# ---------- in mesh.process eingebunden ----------

@needs_node
def test_process_mit_bild_texturiert_und_haelt_ziel_ausrichtung_und_uv():
    raw = roh_mesh(80, 120)                                                  # 19 200 Dreiecke
    out, stats = run(mesh.process(raw, max_triangles=4000, height_m=1.8, timeout_s=60, image=bild(alpha=True)))
    assert stats["textured"] is True and stats["texture_px"] and stats["triangles_in"] == 19200
    assert stats["triangles_out"] <= 4000 * 1.05                              # P4: Ziel + 5 %
    assert stats["bytes_in"] == len(raw) and stats["bytes_out"] == len(out) < len(raw)
    lo, hi = measured_box(out)
    assert lo[1] == pytest.approx(0.0, abs=0.005) and hi[1] - lo[1] == pytest.approx(1.8, abs=0.005)
    doc, _ = mesh.read_glb(out)
    attrs = doc["meshes"][0]["primitives"][0]["attributes"]
    assert "TEXCOORD_0" in attrs and "NORMAL" in attrs                         # UV überlebt die Vereinfachung
    material = doc["materials"][doc["meshes"][0]["primitives"][0]["material"]]["pbrMetallicRoughness"]   # P4: PBR bleibt
    assert material["baseColorTexture"] and material["metallicFactor"] == 0 and material["roughnessFactor"] == pytest.approx(0.8)
    assert len(doc["images"]) == 1 and "bufferView" in doc["images"][0]        # P4: Textur bleibt eingebettet


@needs_node
def test_process_ohne_bild_bleibt_grau_wie_bisher():
    out, stats = run(mesh.process(roh_mesh(40, 60), max_triangles=2000, height_m=1.0, timeout_s=60))
    assert stats["textured"] is False and stats["texture_px"] is None and stats["color_reason"] == "kein Eingabebild"
    doc, _ = mesh.read_glb(out)
    assert "TEXCOORD_0" not in doc["meshes"][0]["primitives"][0]["attributes"] and not doc.get("images")


@needs_node
def test_process_mit_kaputtem_bild_bleibt_grau_ohne_fehler():
    out, stats = run(mesh.process(roh_mesh(40, 60), max_triangles=2000, height_m=1.0, timeout_s=60, image=b"kein bild"))
    assert stats["textured"] is False and "nicht lesbar" in stats["color_reason"]
    mesh.check_glb(out)


@needs_node
def test_process_mit_unverstandenem_modell_bleibt_grau():
    out, stats = run(mesh.process(make_sphere_glb(20, 30, textured=True), max_triangles=2000, height_m=1.0, timeout_s=60,
                                  image=bild()))
    assert stats["textured"] is False and "schon UV" in stats["color_reason"]
    mesh.check_glb(out)


@needs_node
def test_engine_gibt_das_eingabebild_weiter_und_json_hat_textured(_db):
    import json
    import uuid

    from conftest import TEST_ROOT

    from backend import backends, engine, store
    from backend.fake_backend import FakeBackend

    workspace = TEST_ROOT / "workspaces" / uuid.uuid4().hex
    workspace.mkdir(parents=True)
    (workspace / "bild.png").write_bytes(bild(alpha=True))
    backends.set_backend(FakeBackend(steps=1, glb=roh_mesh(40, 60)))
    jid = store.create(user_id="u-farbe", username="farbe", workspace=str(workspace), backend="fake", image="bild.png",
                       views_json="[]", prompt="", max_triangles=2000, height_m=1.0, quality="fast", name="farbig", timeout_s=1800)
    for _ in range(4):
        run(engine.tick())
    job = store.get(jid)
    assert job["state"] == "done", job["error_text"]
    info = json.loads((workspace / "models" / "farbig.json").read_text())
    assert info["textured"] is True and len(info["texture_px"]) == 2
    doc, _ = mesh.read_glb((workspace / "models" / "farbig.glb").read_bytes())
    assert doc["images"] and "TEXCOORD_0" in doc["meshes"][0]["primitives"][0]["attributes"]
    # Eingabebild später gelöscht: Modell wird grau, der Auftrag scheitert nicht
    (workspace / "bild2.png").write_bytes(bild(alpha=True))
    backends.set_backend(FakeBackend(steps=1, glb=roh_mesh(40, 60)))
    jid2 = store.create(user_id="u-farbe", username="farbe", workspace=str(workspace), backend="fake", image="bild2.png",
                        views_json="[]", prompt="", max_triangles=2000, height_m=1.0, quality="fast", name="grau", timeout_s=1800)
    run(engine.tick())
    (workspace / "bild2.png").unlink()
    for _ in range(4):
        run(engine.tick())
    assert store.get(jid2)["state"] == "done"
    assert json.loads((workspace / "models" / "grau.json").read_text())["textured"] is False


# ---------- P5: lädt in three.js ----------

@needs_node
def test_p5_texturiertes_ergebnis_laedt_in_threejs_ohne_netz(tmp_path):
    import http.server
    import threading

    sync_api = pytest.importorskip("playwright.sync_api", reason="Python-Paket playwright fehlt – Browser-Test übersprungen")
    if not (THREE / "build" / "three.module.js").is_file():
        pytest.skip("three.js liegt nicht unter /opt/hydrahive2/frontend/node_modules/three – Browser-Test übersprungen")
    out, stats = run(mesh.process(roh_mesh(100, 140), max_triangles=6000, height_m=1.5, timeout_s=60, image=bild(alpha=True)))
    assert stats["textured"] is True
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
    assert res["tris"] == stats["triangles_out"] <= 6000 * 1.05
    assert res["textured"] and res["pbr"] and res["normals"] and res["gl"]
    assert res["min"][1] == pytest.approx(0.0, abs=0.005) and res["max"][1] == pytest.approx(1.5, abs=0.005)


# ---------- echte Probe ----------

@needs_node
@needs_probe
def test_echte_probe_mit_farbe_misst_und_schreibt_ergebnis():
    import time

    raw = (PROBE_DIR / "h21.glb").read_bytes()
    image = (PROBE_DIR / "probe.png").read_bytes()
    t0 = time.monotonic()
    out, stats = run(mesh.process(raw, max_triangles=20000, height_m=1.0, timeout_s=120, image=image))
    seconds = time.monotonic() - t0
    assert stats["textured"] is True and stats["triangles_in"] == 410598 and stats["triangles_out"] <= 20000 * 1.05
    assert stats["bytes_out"] < stats["bytes_in"] / 20 and seconds < 30                 # Ziel aus dem Auftrag: < 30 s
    lo, hi = measured_box(out)
    assert lo[1] == pytest.approx(0.0, abs=0.003) and hi[1] == pytest.approx(1.0, abs=0.003)
    doc, _ = mesh.read_glb(out)
    assert "TEXCOORD_0" in doc["meshes"][0]["primitives"][0]["attributes"] and doc["images"]
    (PROBE_DIR / "h21_farbe.glb").write_bytes(out)
    print("PROBE-FARBE", {k: stats[k] for k in ("triangles_in", "triangles_out", "bytes_in", "bytes_out", "texture_px")},
          round(seconds, 1), "s")


@needs_probe
def test_echte_probe_farbe_im_rohmesh_dauert_unter_30_sekunden():
    import time

    raw = (PROBE_DIR / "h21.glb").read_bytes()
    image = (PROBE_DIR / "probe.png").read_bytes()
    doc, binary = mesh.read_glb(raw)
    t0 = time.monotonic()
    new_bin, info = color.apply(doc, binary, image)
    seconds = time.monotonic() - t0
    assert info["textured"] is True and seconds < 30
    uv = uv_of(doc, new_bin)
    assert len(uv) >= 200946 and all(0.0 <= u <= 1.0 and 0.0 <= v <= 1.0 for u, v in uv)     # Ecken an der Grenze doppelt
    assert info["triangles_front"] + info["triangles_back"] == 410598 and info["triangles_back"] > 50000
    print("PROBE-ROH", round(seconds, 1), "s", len(uv), "Ecken", info["triangles_front"], "vorn", info["triangles_back"], "hinten", info["back_color"])


