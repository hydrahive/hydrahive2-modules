"""Ein Modell druckfertig machen (S1, Zieldokument bild3d.md 4.6): `bpy/print_prepare.py` in Blender ausführen.

`prepare` prüft Ein- und Ausgabepfade mit `paths.resolve_inside`/`paths.print_dir` (eigene, strenge Prüfung –
siehe `backend/paths.py`, bewusst nicht `hydrahive.tools._path.safe_path`), entpackt das GLB VOR dem Blender-Lauf
mit `_unpack_meshopt` (siehe dort), ruft das Skript über `hydrahive.system.blender_api.run_script` (CPU, kein Netz,
nur der Workspace beschreibbar, `bpy/`-Ordner des installierten Moduls schreibgeschützt eingeblendet) und liest
danach den Bericht `<name>.print.json`.

Fehler aus der Kern-API werden zu `Bild3dError`: `BlenderUnavailable` → `bild3d_blender_missing` (Admin muss das
Zusatz-Modul „3D / Blender“ einrichten); ein Exit-Code ≠ 0 oder ein Timeout → `bild3d_print_failed` mit einem
gekürzten Ausschnitt aus `stderr_tail` (keine vollen Pfade, keine Workspace-internen Details nach außen).
"""
from __future__ import annotations

import json
import os
import subprocess
import uuid
from pathlib import Path

from hydrahive.system.blender_api import BlenderInputError, BlenderUnavailable, run_script

from . import paths
from .errors import Bild3dError
from .mesh import GLTFPACK_DIR, find_node, verify_gltfpack

BPY_DIR = Path(__file__).resolve().parents[1] / "bpy"
SCRIPT = BPY_DIR / "print_prepare.py"
DEFAULT_VOXEL_MM = 0.4
TIMEOUT_S = 300
STDERR_TAIL_CHARS = 500
UNPACK_TIMEOUT_S = 60.0
UNPACK_SUBDIR = ".printprep_unpack"


def _err(code: str, detail: str = "") -> Bild3dError:
    return Bild3dError(code, detail)


def _unpack_meshopt(src: Path, workdir: Path) -> Path:
    """GLB mit dem mitgelieferten `gltfpack -noq` (ohne `-cc`) nach `<workdir>/out.glb` entpacken.

    Unsere eigenen Ergebnis-GLBs aus `backend/mesh.process` nutzen `EXT_meshopt_compression` (S2a-Befund A: Blenders
    `io_scene_gltf2` kann das nicht lesen – „EXT_meshopt_compression is not available“). `-noq` ohne `-cc` erzeugt
    ein GLB mit reinen Float-Attributen, das jeder glTF-Importer ohne Meshopt-Dekoder lesen kann – gleiche
    `gltfpack`-Kopie und gleiches `node --permission`-Muster wie `backend.mesh._run_gltfpack`, aber als eigener
    kleiner, synchroner Aufruf (bewusst nicht aus dem S2a-Branch gemergt, siehe Modul-Auftrag). Modelle ohne
    Meshopt (z. B. rohe Hunyuan-Ausgaben) laufen unverändert durch `gltfpack`, das ändert an ihnen nichts Wichtiges.
    """
    node = find_node()
    if not node:
        raise _err("bild3d_node_missing")
    verify_gltfpack()
    workdir.mkdir(parents=True, exist_ok=True)
    in_path, out_path = workdir / "in.glb", workdir / "out.glb"
    in_path.write_bytes(src.read_bytes())
    out_path.unlink(missing_ok=True)
    cmd = [node, "--permission", f"--allow-fs-read={GLTFPACK_DIR}", f"--allow-fs-read={workdir}",
           f"--allow-fs-write={workdir}", str(GLTFPACK_DIR / "cli.js"), "-i", str(in_path), "-o", str(out_path), "-noq"]
    env = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": str(workdir)}
    try:
        proc = subprocess.run(cmd, cwd=workdir, env=env, capture_output=True, timeout=UNPACK_TIMEOUT_S)
    except FileNotFoundError:
        raise _err("bild3d_node_missing") from None
    except subprocess.TimeoutExpired:
        raise _err("bild3d_timeout", "gltfpack (printprep)") from None
    if proc.returncode != 0 or not out_path.is_file():
        tail = proc.stderr.decode("utf-8", "replace").strip().replace(str(workdir), "<arbeit>")[-200:]
        raise _err("bild3d_print_failed", f"gltfpack ist fehlgeschlagen: {tail}")
    return out_path


def _cleanup_unpack_dir(workdir: Path) -> None:
    """Nur die eigenen Dateien entfernen, nie `shutil.rmtree`."""
    for filename in ("in.glb", "out.glb"):
        try:
            (workdir / filename).unlink(missing_ok=True)
        except OSError:
            pass
    try:
        os.rmdir(workdir)
    except OSError:
        pass


def _validate_name(name: str) -> str:
    if not isinstance(name, str) or not name.strip():
        raise _err("bild3d_bad_input", "name darf nicht leer sein")
    stripped = name.strip()
    if len(stripped) > 64 or "/" in stripped or "\\" in stripped or stripped in (".", ".."):
        raise _err("bild3d_bad_input", "name ist ungültig")
    return stripped


def _validate_positive(value: float, field: str, *, allow_zero: bool = False) -> float:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        raise _err("bild3d_bad_input", f"{field} muss eine Zahl sein")
    v = float(value)
    if not (v == v and v not in (float("inf"), float("-inf"))):           # NaN/Inf
        raise _err("bild3d_bad_input", f"{field} ist ungültig")
    if allow_zero and v < 0:
        raise _err("bild3d_bad_input", f"{field} darf nicht negativ sein")
    if not allow_zero and v <= 0:
        raise _err("bild3d_bad_input", f"{field} muss größer als 0 sein")
    return v


async def prepare(workspace: Path, model_rel: str, *, height_mm: float, voxel_mm: float = DEFAULT_VOXEL_MM,
                  base_mm: float = 0.0, hollow_mm: float = 0.0) -> dict:
    """GLB (`model_rel`, relativ zum Workspace) druckfertig machen. Rückgabe: der Bericht aus `<name>.print.json`.

    Export (STL/3MF/Bericht) landet unter `<workspace>/print/<name>.*`; `name` ist der Dateiname des Modells ohne
    Endung. Fehler sind immer `Bild3dError`.
    """
    model_path = paths.resolve_inside(workspace, model_rel)
    name = _validate_name(model_path.stem)
    height = _validate_positive(height_mm, "height_mm")
    voxel = _validate_positive(voxel_mm, "voxel_mm")
    base = _validate_positive(base_mm, "base_mm", allow_zero=True)
    hollow = _validate_positive(hollow_mm, "hollow_mm", allow_zero=True)

    out_dir = paths.print_dir(workspace)
    out_rel = paths.relative_to_workspace(workspace, out_dir)

    unpack_dir = workspace.resolve() / UNPACK_SUBDIR / uuid.uuid4().hex
    try:
        unpacked = _unpack_meshopt(model_path, unpack_dir)
        model_rel_in_ws = paths.relative_to_workspace(workspace, unpacked)

        args = [
            "--input", model_rel_in_ws, "--out-dir", out_rel, "--name", name,
            "--height-mm", str(height), "--voxel-mm", str(voxel), "--base-mm", str(base), "--hollow-mm", str(hollow),
        ]
        try:
            res = await run_script(workspace=workspace, script=SCRIPT, owner="bild3d", args=args,
                                   device="cpu", timeout=TIMEOUT_S, read_only_dirs=[BPY_DIR])
        except BlenderUnavailable as exc:
            raise _err("bild3d_blender_missing", str(exc)) from None
        except BlenderInputError as exc:
            raise _err("bild3d_bad_input", str(exc)) from None
    finally:
        _cleanup_unpack_dir(unpack_dir)

    if not res.ok:
        tail = res.stderr_tail[-STDERR_TAIL_CHARS:] if res.stderr_tail else ""
        reason = "Zeitüberschreitung" if res.timed_out else f"Exit-Code {res.exit_code}"
        raise _err("bild3d_print_failed", f"{reason}: {tail}")

    report_path = out_dir / f"{name}.print.json"
    try:
        report = json.loads(report_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raise _err("bild3d_print_failed", "Bericht wurde nicht geschrieben") from None
    if not isinstance(report, dict):
        raise _err("bild3d_print_failed", "Bericht ist ungültig")
    return report
