"""S2a Teil 2: Ausgabe von `printcolor` – 3MF (`threemf.py`), Vorschau-GLB (`preview.py`), Pipeline (`pipeline.py`)
und das Werkzeug `print_colors` (`tools.py`). Nutzt den texturierten Testwürfel aus `test_printcolor_core.py`
(3 Farbbänder: rot, grün, blau) und braucht `node` (gltfpack) für den Pipeline-Lauf.
"""
from __future__ import annotations

import asyncio
import os
import shutil
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

import pytest

MODULE_DIR = Path(__file__).resolve().parents[1]
if str(MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(MODULE_DIR))

from backend.printcolor import pipeline, preview, threemf  # noqa: E402
from test_printcolor_core import make_textured_cube_glb  # noqa: E402

HAS_NODE = shutil.which("node") is not None
needs_node = pytest.mark.skipif(not HAS_NODE, reason="node fehlt – gltfpack läuft nicht, Test übersprungen")

_MODEL_NS = {"m": "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"}


def run(coro):
    return asyncio.run(coro)


# ---------- 1. threemf.write_3mf ----------

_MAT = "{http://schemas.microsoft.com/3dmanufacturing/material/2015/02}"


def _cube():
    """Geschlossener Würfel 10 mm, Ecken NICHT geteilt (wie die erste, fehlerhafte Fassung sie schrieb)."""
    c = [(0, 0, 0), (10, 0, 0), (10, 10, 0), (0, 10, 0), (0, 0, 10), (10, 0, 10), (10, 10, 10), (0, 10, 10)]
    faces = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5),
             (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]
    verts, tris = [], []
    for a, b, cc in faces:
        base = len(verts)
        verts += [tuple(float(x) for x in c[a]), tuple(float(x) for x in c[b]), tuple(float(x) for x in c[cc])]
        tris.append((base, base + 1, base + 2))
    labels = [0, 0, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2]          # Boden rot, Deckel grün, Seiten blau
    return verts, tris, labels


def _read(out):
    with zipfile.ZipFile(out) as zf:
        names = zf.namelist()
        return names, ET.fromstring(zf.read("3D/3dmodel.model"))


def test_write_3mf_standard_farben_je_dreieck(tmp_path):
    """Bambu liest bei fremden 3MF nur Geometrie + Standard-Farben (m:colorgroup, pid/p1) – kein model_settings."""
    v, t, lab = _cube()
    out = tmp_path / "w.3mf"
    threemf.write_3mf(out, v, t, lab, ["#ff0000", "#00ff00", "#0000ff"], "wuerfel")
    names, root = _read(out)
    assert "3D/3dmodel.model" in names and "Metadata/model_settings.config" not in names
    groups = list(root.iter(f"{_MAT}colorgroup"))
    assert len(groups) == 1 and [c.get("color") for c in groups[0]] == ["#FF0000", "#00FF00", "#0000FF"]
    gid = groups[0].get("id")
    obj = root.find(".//m:object", _MODEL_NS)
    assert obj.get("pid") == gid and obj.get("pindex") == "0"
    tris = root.findall(".//m:triangle", _MODEL_NS)
    assert [int(x.get("p1")) for x in tris] == lab and all(x.get("pid") == gid for x in tris)


def test_write_3mf_verschweisst_ecken_geschlossen(tmp_path):
    """Befund 04.12.: ungeteilte Ecken → Bambu „59679 open edges“. Jetzt geschweißt: Würfel hat 8 Ecken, 0 offen."""
    v, t, lab = _cube()
    info = threemf.write_3mf(tmp_path / "w.3mf", v, t, lab, ["#ff0000", "#00ff00", "#0000ff"], "w")
    assert info == {"vertices": 8, "triangles": 12, "open_edges": 0}
    _names, root = _read(tmp_path / "w.3mf")
    n = len(root.findall(".//m:vertex", _MODEL_NS))
    assert n == 8
    for tri in root.findall(".//m:triangle", _MODEL_NS):
        assert all(0 <= int(tri.get(k)) < n for k in ("v1", "v2", "v3"))


def test_write_3mf_z_und_application(tmp_path):
    v, t, lab = _cube()
    threemf.write_3mf(tmp_path / "w.3mf", v, t, lab, ["#ff0000", "#00ff00", "#0000ff"], "w")
    _names, root = _read(tmp_path / "w.3mf")
    zs = [float(x.get("z")) for x in root.findall(".//m:vertex", _MODEL_NS)]
    assert min(zs) == pytest.approx(0.0) and max(zs) == pytest.approx(10.0)
    app = [m.text for m in root.findall("m:metadata", _MODEL_NS) if m.get("name") == "Application"]
    assert app and not app[0].startswith("BambuStudio-")             # wir geben uns nicht als Bambu aus


def test_write_3mf_fehlerfaelle(tmp_path):
    from backend.errors import Bild3dError
    v, t, lab = _cube()
    with pytest.raises(Bild3dError):
        threemf.write_3mf(tmp_path / "x.3mf", v, t, lab, ["#ff0000"], "x")            # Farbindex 2 fehlt
    with pytest.raises(Bild3dError):
        threemf.write_3mf(tmp_path / "x.3mf", v, [(0, 1, 99)], [0], ["#ff0000"], "x")  # Index außerhalb
    with pytest.raises(Bild3dError):
        threemf.write_3mf(tmp_path / "x.3mf", v, t, lab[:-1], ["#ff0000"] * 3, "x")    # Längen passen nicht
    with pytest.raises(Bild3dError):
        threemf.write_3mf(tmp_path / "x.3mf", v, t, lab, ["rot", "grün", "blau"], "x")  # keine Hex-Farbe


def test_transfer_auf_geschlossenes_netz(tmp_path):
    """Farbe vom (offenen) Farbnetz auf ein anderes, geschlossenes Netz übertragen (nächstes Dreieck)."""
    from backend.printcolor import transfer
    v, t, lab = _cube()
    wv, wt, _ = threemf.weld(v, t)
    # Ziel: derselbe Würfel, 2 mm höher (Sockel) – Oberkante wird angeglichen
    dst = [(x, y, z + 2.0) for x, y, z in wv]
    src = transfer.align_source(v, dst)
    assert max(p[2] for p in src) == pytest.approx(12.0)
    out = transfer.transfer_labels(src, t, lab, dst, wt)
    assert out == lab                                               # gleiche Dreiecke → gleiche Farben


def test_read_binary_stl_und_fehler(tmp_path):
    import struct
    from backend.errors import Bild3dError
    from backend.printcolor import transfer
    v, t, _ = _cube()
    body = b"".join(struct.pack("<12fH", 0, 0, 0, *v[a], *v[b], *v[c], 0) for a, b, c in t)
    stl = tmp_path / "w.stl"
    stl.write_bytes(b"\0" * 80 + struct.pack("<I", len(t)) + body)
    rv, rt = transfer.read_binary_stl(stl)
    assert len(rt) == 12 and threemf.open_edges(threemf.weld(rv, rt)[1]) == 0
    (tmp_path / "kaputt.stl").write_bytes(b"solid x\n")
    with pytest.raises(Bild3dError):
        transfer.read_binary_stl(tmp_path / "kaputt.stl")


# ---------- 2. preview.write_preview_glb ----------

def test_preview_glb_gleiche_anteile_wie_eingabe(tmp_path):
    vertices = [(-5.0, -5.0, 0.0), (5.0, -5.0, 0.0), (5.0, 5.0, 0.0), (-5.0, 5.0, 0.0), (0.0, 0.0, 10.0)]
    triangles = [(0, 1, 2), (0, 2, 3), (0, 1, 4)]
    labels = [0, 0, 1]
    colors = ["#ff0000", "#00ff00"]
    out = tmp_path / "preview.glb"
    stats = preview.write_preview_glb(str(out), vertices, triangles, labels, colors)
    assert out.is_file() and out.stat().st_size > 0
    by_hex = {c["hex"]: c for c in stats["colors"]}
    assert by_hex["#ff0000"]["triangles"] == 2
    assert by_hex["#00ff00"]["triangles"] == 1
    total_percent = sum(c["percent"] for c in stats["colors"])
    assert abs(total_percent - 100.0) < 0.1


def test_preview_glb_je_farbe_eigenes_material(tmp_path):
    from backend import mesh as mesh_mod
    vertices = [(-5.0, -5.0, 0.0), (5.0, -5.0, 0.0), (5.0, 5.0, 0.0)]
    triangles = [(0, 1, 2)]
    labels = [0]
    colors = ["#112233"]
    out = tmp_path / "preview.glb"
    preview.write_preview_glb(str(out), vertices, triangles, labels, colors)
    doc, _binary = mesh_mod.read_glb(out.read_bytes())
    assert len(doc["materials"]) == 1
    factor = doc["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"]
    # glTF: baseColorFactor ist LINEAR (Spezifikation) – sRGB #112233 umgerechnet
    lin = [(c / 255 / 12.92) if c / 255 <= 0.04045 else ((c / 255 + 0.055) / 1.055) ** 2.4 for c in (0x11, 0x22, 0x33)]
    assert factor[:3] == pytest.approx(lin, abs=0.001)


# ---------- 3. pipeline.run (echter gltfpack-Lauf) ----------

@needs_node
def test_pipeline_run_wuerfel_drei_farben(tmp_path):
    (tmp_path / "models").mkdir()
    glb = make_textured_cube_glb()
    (tmp_path / "models" / "cube.glb").write_bytes(glb)

    result = pipeline.run(tmp_path, "models/cube.glb", colors=3)

    threemf_path = tmp_path / "models" / "cube.colors.3mf"
    preview_path = tmp_path / "models" / "cube.colors.glb"
    json_path = tmp_path / "models" / "cube.colors.json"
    assert threemf_path.is_file() and preview_path.is_file() and json_path.is_file()
    assert result["threemf"] == "models/cube.colors.3mf"

    with zipfile.ZipFile(threemf_path) as zf:
        model_tree = ET.fromstring(zf.read("3D/3dmodel.model"))
    groups = list(model_tree.iter(f"{_MAT}colorgroup"))
    assert len(groups) == 1 and 1 <= len(list(groups[0])) <= 3
    used = {int(t.get("p1")) for t in model_tree.findall(".//m:triangle", _MODEL_NS)}
    assert used == set(range(len(list(groups[0]))))                 # jede Farbe kommt vor, keine darüber hinaus

    zs = [float(v.get("z")) for v in model_tree.findall(".//m:vertex", _MODEL_NS)]
    assert abs(min(zs) - 0.0) < 0.1
    assert abs(max(zs) - pipeline.DEFAULT_HEIGHT_MM) < 0.1       # kein <name>.json vorhanden -> Standardhöhe

    # kein .tmp-Ordner bleibt zurück
    assert not (tmp_path / "models" / ".tmp").exists() or not any((tmp_path / "models" / ".tmp").iterdir())


@needs_node
def test_pipeline_run_hoehe_aus_json(tmp_path):
    import json

    (tmp_path / "models").mkdir()
    glb = make_textured_cube_glb()
    (tmp_path / "models" / "cube.glb").write_bytes(glb)
    (tmp_path / "models" / "cube.json").write_text(json.dumps({"height_m": 0.05}), encoding="utf-8")       # 50 mm

    pipeline.run(tmp_path, "models/cube.glb", colors=3)

    with zipfile.ZipFile(tmp_path / "models" / "cube.colors.3mf") as zf:
        model_tree = ET.fromstring(zf.read("3D/3dmodel.model"))
    zs = [float(v.get("z")) for v in model_tree.findall(".//m:vertex", _MODEL_NS)]
    assert abs(max(zs) - 50.0) < 0.5


# ---------- 4. Werkzeug print_colors: Pfad-Angriffe ----------

@pytest.fixture
def admin():
    import uuid as _uuid

    from hydrahive.api.middleware import users

    name = f"b3d-pcolor-{_uuid.uuid4().hex[:8]}"
    users.create(name, "testpass123", "admin")
    return name


def _ctx(user: str, workspace: Path):
    from hydrahive.tools.base import ToolContext

    return ToolContext(session_id="s-test", agent_id="a-test", user_id=user, workspace=workspace)


@needs_node
def test_print_colors_tool_laeuft_mit_gueltigem_modell(workspace, admin):
    from backend import tools

    glb = make_textured_cube_glb()
    (workspace / "models").mkdir(exist_ok=True)
    (workspace / "models" / "cube.glb").write_bytes(glb)
    result = run(tools.PRINT_COLORS.execute({"model": "models/cube.glb", "colors": 3}, _ctx(admin, workspace)))
    assert result.success, result.error
    assert (workspace / "models" / "cube.colors.3mf").is_file()


def test_print_colors_tool_lehnt_punkt_punkt_ab(workspace, admin):
    from backend import tools

    result = run(tools.PRINT_COLORS.execute({"model": "../bild.png"}, _ctx(admin, workspace)))
    assert not result.success
    assert "bild3d_bad_path" in (result.error or "")


def test_print_colors_tool_lehnt_symlink_ab(workspace, admin, tmp_path):
    from backend import tools

    (workspace / "models").mkdir(exist_ok=True)
    glb = make_textured_cube_glb()
    outside = tmp_path / "outside.glb"
    outside.write_bytes(glb)
    os.symlink(outside, workspace / "models" / "link.glb")
    result = run(tools.PRINT_COLORS.execute({"model": "models/link.glb"}, _ctx(admin, workspace)))
    assert not result.success
    assert "bild3d_bad_path" in (result.error or "")


def test_print_colors_tool_lehnt_absoluten_pfad_ausserhalb_ab(workspace, admin):
    from backend import tools

    result = run(tools.PRINT_COLORS.execute({"model": "/etc/passwd"}, _ctx(admin, workspace)))
    assert not result.success
    assert "bild3d_bad_path" in (result.error or "")


def test_print_colors_tool_prueft_palette_hex(workspace, admin):
    from backend import tools

    glb = make_textured_cube_glb()
    (workspace / "models").mkdir(exist_ok=True)
    (workspace / "models" / "cube.glb").write_bytes(glb)
    result = run(tools.PRINT_COLORS.execute({"model": "models/cube.glb", "palette": ["nicht-hex"]},
                                             _ctx(admin, workspace)))
    assert not result.success
    assert "bild3d_bad_input" in (result.error or "")


def test_print_colors_tool_prueft_colors_bereich(workspace, admin):
    from backend import tools

    glb = make_textured_cube_glb()
    (workspace / "models").mkdir(exist_ok=True)
    (workspace / "models" / "cube.glb").write_bytes(glb)
    result = run(tools.PRINT_COLORS.execute({"model": "models/cube.glb", "colors": 10}, _ctx(admin, workspace)))
    assert not result.success
    assert "bild3d_bad_input" in (result.error or "")


def test_uv_texture_transform_wird_angewandt():
    """gltfpack legt die UV-Quantisierung als KHR_texture_transform ab – ohne Anwendung tastet man nur eine Ecke ab
    (Fehler gefunden 04.12.2026 an der Roboter-Probe: alle Farben beige)."""
    from backend.printcolor.glb_read import _uv_transform

    doc = {"materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0, "extensions": {
        "KHR_texture_transform": {"offset": [0.1, 0.2], "scale": [16.0, 8.0]}}}}}]}
    f = _uv_transform(doc, 0)
    assert f(0.0, 0.0) == pytest.approx((0.1, 0.2))
    assert f(0.05, 0.1) == pytest.approx((0.9, 1.0))
    assert _uv_transform({"materials": [{}]}, 0)(0.3, 0.4) == pytest.approx((0.3, 0.4))
