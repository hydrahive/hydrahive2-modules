"""Werkzeuge "Für den Druck vorbereiten" (S1 Teil 2): `print_prepare` legt einen Auftrag an (sofortige Antwort,
job_id), `print_prepare_status` zeigt Stand/Bericht/Ausgabepfade. Blender braucht Minuten – deshalb NIE im
Werkzeug-Aufruf selbst rechnen, sondern im Hintergrund-Job (`printprep_engine.tick`).

Gleiche Capability wie die anderen Werkzeuge der 3D-Werkstatt (`bild3d.agents`, siehe `tools._require_allowed`).
Aufträge gehören einem Nutzer (feste ID) UND einem Workspace; fremde Aufträge sind weder sichtbar noch abbrechbar.
"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from . import paths, printprep, printprep_store as pstore
from .errors import Bild3dError
from .tools_common import fail as _fail, require_allowed as _require_allowed, workspace_of as _workspace

HEIGHT_MM_RANGE = (1.0, 325.0)
VOXEL_MM_RANGE = (0.1, 5.0)
BASE_MM_RANGE = (0.0, 20.0)
HOLLOW_MM_RANGE = (0.0, 10.0)
LIST_LIMIT = 20
_STATE_TEXT = {
    "queued": "wartet", "running": "wird in Blender bearbeitet", "done": "fertig", "failed": "fehlgeschlagen",
    "cancelled": "abgebrochen",
}


def _number_in_range(value: object, name: str, low: float, high: float, default: float) -> float:
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise Bild3dError("bild3d_bad_input", f"{name} muss eine Zahl sein")
    number = float(value)
    if not (number == number) or number in (float("inf"), float("-inf")):      # NaN/Inf
        raise Bild3dError("bild3d_bad_input", f"{name} ist ungültig")
    if not low <= number <= high:
        raise Bild3dError("bild3d_bad_input", f"{name} muss zwischen {low:g} und {high:g} liegen")
    return number


def _create_printprep(args: dict, ctx: ToolContext) -> dict:
    user_id = _require_allowed(ctx)
    model = args.get("model")
    if not isinstance(model, str) or not model.strip():
        raise Bild3dError("bild3d_bad_input", "model (Pfad zum GLB im Workspace) fehlt")
    workspace = _workspace(ctx)
    paths.resolve_inside(workspace, model)                        # nur prüfen: existiert, kein `..`, kein Symlink
    if args.get("height_mm") is None:
        raise Bild3dError("bild3d_bad_input", "height_mm fehlt")
    height_mm = _number_in_range(args.get("height_mm"), "height_mm", *HEIGHT_MM_RANGE, HEIGHT_MM_RANGE[0])
    voxel_mm = _number_in_range(args.get("voxel_mm"), "voxel_mm", *VOXEL_MM_RANGE, printprep.DEFAULT_VOXEL_MM)
    base_mm = _number_in_range(args.get("base_mm"), "base_mm", *BASE_MM_RANGE, 0.0)
    hollow_mm = _number_in_range(args.get("hollow_mm"), "hollow_mm", *HOLLOW_MM_RANGE, 0.0)
    params = {"height_mm": height_mm, "voxel_mm": voxel_mm, "base_mm": base_mm, "hollow_mm": hollow_mm}
    job_id = pstore.create(user_id=user_id, username=ctx.user_id, workspace=str(workspace), model=model.strip(),
                           params_json=json.dumps(params))
    return {
        "job_id": job_id, "state": "queued", "state_text": _STATE_TEXT["queued"],
        "note": ("Der Auftrag läuft im Hintergrund in Blender und kann einige Minuten dauern. Mit "
                 "`print_prepare_status` und dieser job_id siehst du den Stand; Ergebnis (STL/3MF/Bericht) liegt "
                 "danach unter `print/` im Workspace."),
    }


async def _print_prepare(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        return ToolResult.ok(await asyncio.to_thread(_create_printprep, args or {}, ctx))
    except Bild3dError as err:
        return _fail(err)


def _describe_printprep(job: dict) -> dict:
    out: dict = {
        "job_id": job["id"], "state": job["state"], "state_text": _STATE_TEXT.get(job["state"], job["state"]),
        "model": job["model"], "created_at": job["created_at"], "started_at": job["started_at"],
        "finished_at": job["finished_at"],
    }
    try:
        out["params"] = json.loads(job["params_json"] or "{}")
    except ValueError:
        out["params"] = {}
    if job["state"] == "failed":
        out["error"] = {"code": job["error_code"] or "", "text": job["error_text"] or ""}
    if job["state"] == "done":
        try:
            report = json.loads(job["report_json"] or "{}")
        except ValueError:
            report = {}
        name = Path(job["model"]).stem
        out["report"] = report
        out["files"] = {"stl": f"print/{name}.stl", "3mf": f"print/{name}.3mf", "json": f"print/{name}.print.json"}
    return out


def _status_printprep(args: dict, ctx: ToolContext) -> dict:
    user_id = _require_allowed(ctx)
    workspace = str(_workspace(ctx))
    job_id = args.get("job_id")
    if job_id is not None and not isinstance(job_id, str):
        raise Bild3dError("bild3d_bad_input", "job_id muss ein Text sein")
    job_id = (job_id or "").strip()
    if not job_id:
        jobs = pstore.list_owned(user_id, workspace, limit=LIST_LIMIT)
        return {"jobs": [_describe_printprep(j) for j in jobs], "count": len(jobs)}
    job = pstore.get_owned(user_id, workspace, job_id)
    if job is None:
        raise Bild3dError("bild3d_job_not_found")
    return _describe_printprep(job)


async def _print_prepare_status(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        return ToolResult.ok(await asyncio.to_thread(_status_printprep, args or {}, ctx))
    except Bild3dError as err:
        return _fail(err)


PRINT_PREPARE = Tool(
    name="print_prepare",
    description=(
        "Macht ein vorhandenes 3D-Modell (.glb im Workspace) druckfertig: wasserdicht (Voxel-Neuaufbau), Größe in "
        "mm, flach auf der Druckplatte, optional ein Sockel und optional hohl (wenn sicher möglich). Läuft im "
        "Hintergrund in Blender und kann einige Minuten dauern; das Werkzeug antwortet sofort mit einer job_id. "
        "Den Stand liest du mit `print_prepare_status`; Ergebnis (STL, 3MF, Prüfbericht) liegt danach unter "
        "`print/` im Workspace. Braucht das Zusatz-Modul „3D / Blender“."),
    schema={
        "type": "object",
        "properties": {
            "model": {"type": "string", "description": "Pfad zum GLB, relativ zum Workspace."},
            "height_mm": {"type": "number", "minimum": HEIGHT_MM_RANGE[0], "maximum": HEIGHT_MM_RANGE[1],
                          "description": "Zielhöhe in Millimetern (1 bis 325, Druckbett H3C)."},
            "voxel_mm": {"type": "number", "minimum": VOXEL_MM_RANGE[0], "maximum": VOXEL_MM_RANGE[1],
                        "default": VOXEL_MM_RANGE[0], "description": "Voxelgröße beim Neuaufbau (0,1 bis 5 mm)."},
            "base_mm": {"type": "number", "minimum": BASE_MM_RANGE[0], "maximum": BASE_MM_RANGE[1], "default": 0,
                       "description": "Sockelhöhe in mm, 0 = kein Sockel."},
            "hollow_mm": {"type": "number", "minimum": HOLLOW_MM_RANGE[0], "maximum": HOLLOW_MM_RANGE[1],
                         "default": 0, "description": "Wandstärke für hohl in mm, 0 = massiv."},
        },
        "required": ["model", "height_mm"],
    },
    execute=_print_prepare,
    category="3d",
)

PRINT_PREPARE_STATUS = Tool(
    name="print_prepare_status",
    description=(
        "Zeigt den Stand eines Druckfertig-Auftrags (`print_prepare`): Zustand, Prüfbericht (wasserdicht, Maße, "
        "Volumen, passt aufs Druckbett), Ausgabepfade. Ohne job_id: Liste deiner letzten Aufträge in diesem "
        "Workspace."),
    schema={
        "type": "object",
        "properties": {
            "job_id": {"type": "string", "description": "Auftrags-ID aus `print_prepare`. Leer = Liste."},
        },
        "required": [],
    },
    execute=_print_prepare_status,
    category="3d",
)
