"""Ein Modell druckfertig machen (S1, Zieldokument bild3d.md 4.6): `bpy/print_prepare.py` in Blender ausführen.

`prepare` prüft Ein- und Ausgabepfade mit `paths.resolve_inside`/`paths.print_dir` (eigene, strenge Prüfung –
siehe `backend/paths.py`, bewusst nicht `hydrahive.tools._path.safe_path`), ruft das Skript über
`hydrahive.system.blender_api.run_script` (CPU, kein Netz, nur der Workspace beschreibbar, `bpy/`-Ordner des
installierten Moduls schreibgeschützt eingeblendet) und liest danach den Bericht `<name>.print.json`.

Fehler aus der Kern-API werden zu `Bild3dError`: `BlenderUnavailable` → `bild3d_blender_missing` (Admin muss das
Zusatz-Modul „3D / Blender“ einrichten); ein Exit-Code ≠ 0 oder ein Timeout → `bild3d_print_failed` mit einem
gekürzten Ausschnitt aus `stderr_tail` (keine vollen Pfade, keine Workspace-internen Details nach außen).
"""
from __future__ import annotations

import json
from pathlib import Path

from hydrahive.system.blender_api import BlenderInputError, BlenderUnavailable, run_script

from . import paths
from .errors import Bild3dError

BPY_DIR = Path(__file__).resolve().parents[1] / "bpy"
SCRIPT = BPY_DIR / "print_prepare.py"
DEFAULT_VOXEL_MM = 0.4
TIMEOUT_S = 300
STDERR_TAIL_CHARS = 500


def _err(code: str, detail: str = "") -> Bild3dError:
    return Bild3dError(code, detail)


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
    model_rel_in_ws = paths.relative_to_workspace(workspace, model_path)
    out_rel = paths.relative_to_workspace(workspace, out_dir)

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
