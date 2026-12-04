"""S1 Teil 1: `backend/printprep.py` – `run_script` gemockt (keine Blender-Abhängigkeit) plus ein Echtlauf-Test,
der nur läuft, wenn Blender da ist.

Bewusst ohne conftest.py: `prepare` braucht weder Datenbank noch HydraHive-Kern (wie `test_mesh.py`).
"""
from __future__ import annotations

import asyncio
import json
import os
import shutil
import struct
import sys
import zipfile
from pathlib import Path

import pytest

MODULE_DIR = Path(__file__).resolve().parents[1]
if str(MODULE_DIR) not in sys.path:
    sys.path.insert(0, str(MODULE_DIR))
CORE_SRC = MODULE_DIR.parents[1] / "kern-main" / "core" / "src"
if CORE_SRC.is_dir() and str(CORE_SRC) not in sys.path:
    sys.path.insert(0, str(CORE_SRC))

from backend import printprep  # noqa: E402
from backend.errors import Bild3dError  # noqa: E402
from hydrahive.system.blender_api import BlenderRunResult, BlenderUnavailable  # noqa: E402

TEST_BLENDER = os.environ.get("HH_TEST_BLENDER", "").strip()
HAS_BLENDER = bool(TEST_BLENDER and Path(TEST_BLENDER).is_file()) or any(
    Path(p).exists() for p in ("/var/lib/hydrahive2/blender", "/opt/hh-blender", "/opt/blender")
) or shutil.which("blender") is not None
needs_blender = pytest.mark.skipif(not HAS_BLENDER, reason="Blender fehlt (HH_TEST_BLENDER//opt/hh-blender) – Echtlauf übersprungen")


@pytest.fixture
def real_blender(monkeypatch, tmp_path_factory):
    """`HH_TEST_BLENDER` auf einen echten Blender umbiegen (gleiches Muster wie `s1probe/probe.py`):
    `blender_run.is_installed`/`blender_exe` werden direkt ersetzt. `modules_dir` muss auf einen Ordner UNTER
    TEST_ROOT zeigen (die Isolation in `_hh_isolation.py` verbietet `/var/lib/hydrahive2`, wo dieser Worktree
    liegt) – deshalb kopieren wir `bpy/` einmal dorthin und biegen `printprep.BPY_DIR`/`SCRIPT` mit um."""
    if not TEST_BLENDER:
        pytest.skip("HH_TEST_BLENDER nicht gesetzt – kein fest verdrahteter Blender-Pfad für den Echtlauf")
    from hydrahive.settings import settings
    from hydrahive.tools import blender_run as br

    fake_modules = tmp_path_factory.mktemp("bild3d-modules")
    bpy_copy = fake_modules / "bild3d" / "bpy"
    shutil.copytree(MODULE_DIR / "bpy", bpy_copy)

    monkeypatch.setattr(settings, "modules_dir", fake_modules, raising=False)
    monkeypatch.setattr(printprep, "BPY_DIR", bpy_copy)
    monkeypatch.setattr(printprep, "SCRIPT", bpy_copy / "print_prepare.py")
    monkeypatch.setattr(br, "is_installed", lambda: True)
    monkeypatch.setattr(br, "blender_exe", lambda: Path(TEST_BLENDER))
    yield


def run(coro):
    return asyncio.run(coro)


def _ok_result(stdout: str = "ok") -> BlenderRunResult:
    return BlenderRunResult(exit_code=0, stdout_tail=stdout, stderr_tail="", timed_out=False, duration_s=1.0)


def _fail_result(exit_code: int = 1, stderr: str = "boom") -> BlenderRunResult:
    return BlenderRunResult(exit_code=exit_code, stdout_tail="", stderr_tail=stderr, timed_out=False, duration_s=1.0)


def _write_report(out_dir: Path, name: str, **overrides) -> dict:
    report = {
        "watertight": True, "non_manifold_edges": 0, "volume_cm3": 1.23, "size_mm": [10.0, 10.0, 10.0],
        "triangles": 12, "fits_h3c": True, "base_mm": 0.0, "hollow_mm": 0.0, "hollow_done": False, "warnings": [],
    } | overrides
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / f"{name}.print.json").write_text(json.dumps(report), encoding="utf-8")
    return report


def _make_workspace(tmp_path: Path, glb_name: str = "model.glb") -> tuple[Path, Path]:
    ws = tmp_path / "ws"
    ws.mkdir()
    glb = ws / glb_name
    glb.write_bytes(b"glTF-dummy")           # Inhalt egal: run_script ist gemockt
    return ws, glb


def _mock_unpack_passthrough(monkeypatch) -> None:
    """`_unpack_meshopt` durch eine reine Kopie ersetzen (kein echter `node`/`gltfpack` nötig) – für Tests, die
    nur `run_script` prüfen, nicht das Entpacken selbst (das prüft der Echtlauf-Test unten)."""

    def fake_unpack(src: Path, workdir: Path) -> Path:
        workdir.mkdir(parents=True, exist_ok=True)
        out = workdir / "out.glb"
        out.write_bytes(src.read_bytes())
        return out

    monkeypatch.setattr(printprep, "_unpack_meshopt", fake_unpack)


# ---------- Argumente / Aufruf ----------

def test_prepare_ruft_run_script_mit_korrekten_argumenten(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)
    captured = {}

    async def fake_run_script(**kwargs):
        captured.update(kwargs)
        out_dir = ws / "print"
        _write_report(out_dir, "model")
        return _ok_result()

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    report = run(printprep.prepare(ws, "model.glb", height_mm=50.0, voxel_mm=0.3, base_mm=2.0, hollow_mm=1.0))

    assert report["watertight"] is True
    assert captured["workspace"] == ws
    assert captured["script"] == printprep.SCRIPT
    assert captured["owner"] == "bild3d"
    assert captured["device"] == "cpu"
    args = captured["args"]
    assert args[0] == "--input"
    assert args[1].startswith(printprep.UNPACK_SUBDIR + "/") and args[1].endswith("out.glb")      # entpackte Kopie
    assert "--out-dir" in args and "print" in args
    assert "--name" in args and "model" in args
    assert "--height-mm" in args and "50.0" in args
    assert "--voxel-mm" in args and "0.3" in args
    assert "--base-mm" in args and "2.0" in args
    assert "--hollow-mm" in args and "1.0" in args


def test_prepare_read_only_dirs_zeigt_auf_bpy_ordner(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)
    captured = {}

    async def fake_run_script(**kwargs):
        captured.update(kwargs)
        _write_report(ws / "print", "model")
        return _ok_result()

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    run(printprep.prepare(ws, "model.glb", height_mm=20.0))

    assert captured["read_only_dirs"] == [printprep.BPY_DIR]
    assert printprep.BPY_DIR.name == "bpy"
    assert (printprep.BPY_DIR / "print_prepare.py").is_file()


def test_prepare_verwendet_standardwerte(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)
    captured = {}

    async def fake_run_script(**kwargs):
        captured.update(kwargs)
        _write_report(ws / "print", "model")
        return _ok_result()

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    run(printprep.prepare(ws, "model.glb", height_mm=20.0))

    args = captured["args"]
    assert "--voxel-mm" in args and str(printprep.DEFAULT_VOXEL_MM) in args
    assert "--base-mm" in args and "0.0" in args
    assert "--hollow-mm" in args and "0.0" in args


def test_prepare_raeumt_entpack_ordner_ohne_rmtree_auf(tmp_path, monkeypatch):
    """Nach `prepare` darf kein Rest unter `.printprep_unpack/<uuid>/` bleiben (Vorgabe: kein `shutil.rmtree`,
    einzelne Dateien `unlink` + `rmdir`)."""
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)

    async def fake_run_script(**kwargs):
        _write_report(ws / "print", "model")
        return _ok_result()

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    run(printprep.prepare(ws, "model.glb", height_mm=20.0))

    unpack_root = ws / printprep.UNPACK_SUBDIR
    assert not unpack_root.exists() or not any(unpack_root.iterdir())


# ---------- Pfad-Angriffe ----------

@pytest.mark.parametrize("bad_rel", ["../../etc/passwd", "/etc/passwd", "../model.glb", "a/../../b.glb"])
def test_prepare_lehnt_pfad_angriffe_ab(tmp_path, monkeypatch, bad_rel):
    ws, glb = _make_workspace(tmp_path)

    async def fake_run_script(**kwargs):
        raise AssertionError("run_script darf bei einem Pfad-Angriff nie aufgerufen werden")

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, bad_rel, height_mm=20.0))
    assert err.value.code == "bild3d_bad_path"


def test_prepare_lehnt_symlink_auf_eingabe_ab(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    link = ws / "link.glb"
    link.symlink_to(glb)

    async def fake_run_script(**kwargs):
        raise AssertionError("run_script darf bei einem Symlink nie aufgerufen werden")

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, "link.glb", height_mm=20.0))
    assert err.value.code == "bild3d_bad_path"


def test_prepare_lehnt_fehlende_datei_ab(tmp_path, monkeypatch):
    ws = tmp_path / "ws"
    ws.mkdir()

    async def fake_run_script(**kwargs):
        raise AssertionError("run_script darf bei einer fehlenden Datei nie aufgerufen werden")

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, "nicht_da.glb", height_mm=20.0))
    assert err.value.code == "bild3d_bad_path"


# ---------- Fehler aus der Kern-API ----------

def test_prepare_ohne_blender_wirft_bild3d_blender_missing(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)

    async def fake_run_script(**kwargs):
        raise BlenderUnavailable("Blender ist nicht installiert.")

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, "model.glb", height_mm=20.0))
    assert err.value.code == "bild3d_blender_missing"


def test_prepare_exit_ungleich_null_wirft_bild3d_print_failed(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)

    async def fake_run_script(**kwargs):
        return _fail_result(exit_code=1, stderr="Traceback: RuntimeError boom")

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, "model.glb", height_mm=20.0))
    assert err.value.code == "bild3d_print_failed"
    assert "boom" in err.value.detail


def test_prepare_timeout_wirft_bild3d_print_failed(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)

    async def fake_run_script(**kwargs):
        return BlenderRunResult(exit_code=0, stdout_tail="", stderr_tail="", timed_out=True, duration_s=300.0)

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, "model.glb", height_mm=20.0))
    assert err.value.code == "bild3d_print_failed"


def test_prepare_fehlender_bericht_wirft_bild3d_print_failed(tmp_path, monkeypatch):
    ws, glb = _make_workspace(tmp_path)
    _mock_unpack_passthrough(monkeypatch)

    async def fake_run_script(**kwargs):
        return _ok_result()                     # Erfolg laut Blender, aber kein Bericht geschrieben

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, "model.glb", height_mm=20.0))
    assert err.value.code == "bild3d_print_failed"


# ---------- Eingabeprüfung ----------

@pytest.mark.parametrize("kwargs", [{"height_mm": 0}, {"height_mm": -1}, {"height_mm": float("nan")},
                                     {"height_mm": 20.0, "voxel_mm": 0}, {"height_mm": 20.0, "base_mm": -1},
                                     {"height_mm": 20.0, "hollow_mm": -1}])
def test_prepare_ungueltige_parameter(tmp_path, monkeypatch, kwargs):
    ws, glb = _make_workspace(tmp_path)

    async def fake_run_script(**kw):
        raise AssertionError("run_script darf bei ungültigen Parametern nie aufgerufen werden")

    monkeypatch.setattr(printprep, "run_script", fake_run_script)
    with pytest.raises(Bild3dError) as err:
        run(printprep.prepare(ws, "model.glb", **kwargs))
    assert err.value.code == "bild3d_bad_input"


# ---------- Echtlauf (nur mit Blender) ----------

def _make_cube_glb() -> bytes:
    """Minimaler Würfel: 8 Ecken, 12 Dreiecke, Y-oben (glTF-Konvention), Kantenlänge 2 (Y: -1..1)."""
    pos = [(-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
           (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)]
    faces = [(0, 1, 2), (0, 2, 3), (4, 6, 5), (4, 7, 6), (0, 4, 5), (0, 5, 1),
             (1, 5, 6), (1, 6, 2), (2, 6, 7), (2, 7, 3), (3, 7, 4), (3, 4, 0)]
    idx = [i for tri in faces for i in tri]
    flat = [c for p in pos for c in p]
    blob = struct.pack(f"<{len(flat)}f", *flat)
    blob += b"\x00" * (-len(blob) % 4)
    idx_offset = len(blob)
    blob += struct.pack(f"<{len(idx)}I", *idx)
    doc = {
        "asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1, "mode": 4}]}],
        "buffers": [{"byteLength": len(blob)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": idx_offset},
                        {"buffer": 0, "byteOffset": idx_offset, "byteLength": len(blob) - idx_offset}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": len(pos), "type": "VEC3",
             "min": [-1.0, -1.0, -1.0], "max": [1.0, 1.0, 1.0]},
            {"bufferView": 1, "componentType": 5125, "count": len(idx), "type": "SCALAR"},
        ],
    }
    text = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text
    pad = b"\x00" * (-len(blob) % 4)
    body += struct.pack("<II", len(blob) + len(pad), 0x004E4942) + blob + pad
    return struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body


@needs_blender
def test_echtlauf_wuerfel_glb_wird_druckfertig(tmp_path, real_blender):
    ws = tmp_path / "ws"
    ws.mkdir()
    (ws / "cube.glb").write_bytes(_make_cube_glb())

    report = run(printprep.prepare(ws, "cube.glb", height_mm=20.0, voxel_mm=0.5))

    assert report["watertight"] is True
    assert report["size_mm"][2] == pytest.approx(20.0, abs=0.2)
    assert report["fits_h3c"] is True

    mf = ws / "print" / "cube.3mf"
    assert mf.is_file()
    with zipfile.ZipFile(mf) as zf:
        names = zf.namelist()
        assert "[Content_Types].xml" in names
        assert "_rels/.rels" in names
        assert "3D/3dmodel.model" in names
        model_xml = zf.read("3D/3dmodel.model").decode("utf-8")
        assert 'unit="millimeter"' in model_xml


@needs_blender
def test_echtlauf_wuerfel_mit_sockel_und_hohl_ist_wasserdicht(tmp_path, real_blender):
    """Regressionstest zu BEFUNDE.md Fall C/D: Sockel UND hohl dürfen keine non-manifold Kanten hinterlassen."""
    ws = tmp_path / "ws"
    ws.mkdir()
    (ws / "cube.glb").write_bytes(_make_cube_glb())

    report = run(printprep.prepare(ws, "cube.glb", height_mm=40.0, voxel_mm=0.5, base_mm=2.0, hollow_mm=2.0))

    assert report["non_manifold_edges"] == 0
    assert report["watertight"] is True
    # Sockel kommt zur Figur dazu: Gesamthöhe > Figur-Höhe, figure_height_mm bleibt die angeforderte Höhe
    assert report["size_mm"][2] == pytest.approx(42.0, abs=0.3)
    assert report["figure_height_mm"] == pytest.approx(40.0, abs=1e-6)
    assert report["base_done"] is True
    # hohl: entweder sauber umgesetzt (watertight bleibt true) oder ehrlich auf massiv zurückgefallen
    if report["hollow_done"]:
        assert report["volume_cm3"] > 0
    else:
        assert any("hohl" in w for w in report["warnings"])
