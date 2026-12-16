"""Agenten-Werkzeug `printer_precheck`: Vor-Druck-Prüfung (D2) einer `.gcode.3mf` aus dem Workspace gegen den
LIVE-Zustand des Druckers. Nur lesen: es lädt nichts hoch und startet nichts (Weg a: Start nur über die Seite mit
Login-Sitzung, `routes_print.py`). Einzige Schreibaktion: mit `patch=true` eine gepatchte Kopie (`printer_model_id`
N10) NEBEN der Datei im eigenen Workspace -- nie überschreiben, nie auf dem Drucker. Freigabe `bild3d.printer`.
"""
from __future__ import annotations

import asyncio
from pathlib import Path

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from ..errors import Bild3dError
from ..paths import relative_to_workspace, resolve_inside
from . import credentials, job
from .tools import _fail, _owned_or_fail, _require_allowed

NOTE = ("Nur geprüft, nichts hochgeladen und nichts gestartet. Starten kann nur der Nutzer selbst auf der "
        "Drucker-Seite (mit Bestätigung); der Start prüft dieselbe Datei dort noch einmal live.")


def _prepare(args: dict, ctx: ToolContext) -> tuple[dict, str, Path, Path, bytes]:
    user_id = _require_allowed(ctx)
    printer_id = (args.get("printer_id") or "").strip()
    rel_path = args.get("path") or ""
    if not printer_id or not rel_path:
        raise Bild3dError("bild3d_printer_bad_input", "printer_id und path sind Pflicht")
    printer = _owned_or_fail(user_id, ctx.user_id, printer_id)
    workspace = Path(ctx.workspace).resolve()
    path = resolve_inside(workspace, rel_path)
    job.check_name(path)
    code = credentials.get_access_code(ctx.user_id, printer_id)
    if not code:
        raise Bild3dError("bild3d_printer_code_missing")
    data = job.read_slice(path)
    patched = None
    if args.get("patch") is True:
        data, patched = job.maybe_patch(path, data)
    return printer, code, workspace, patched or path, data


async def _printer_precheck(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        printer, code, workspace, path, data = await asyncio.to_thread(_prepare, args or {}, ctx)
        result = await job.check_live(printer, code, data)
    except Bild3dError as err:
        return _fail(err)
    patched = path.name != Path(args["path"]).name
    return ToolResult.ok({**result, "file": path.name, "path": relative_to_workspace(workspace, path),
                          "patched_path": relative_to_workspace(workspace, path) if patched else None,
                          "note": NOTE})


PRINTER_PRECHECK = Tool(
    name="printer_precheck",
    description="Vor-Druck-Prüfung einer .gcode.3mf aus dem Workspace gegen den Drucker, wie er JETZT ist (Status "
                "live): je Filament Düse (group_id+1), dort geladene Farbe, Hotend-Typ (Standard/High Flow/TPU), "
                "printer_model_id N10, G-Code-MD5, Drucker frei. Liefert ok, Problemliste, Hinweise, ams_mapping und "
                "Platte. NUR LESEN: lädt nichts hoch, STARTET KEINEN DRUCK. patch=true legt bei falscher Modell-ID "
                "eine Kopie <name>_n10.gcode.3mf daneben an und prüft diese.",
    schema={"type": "object", "properties": {
        "printer_id": {"type": "string", "description": "ID des Druckers (siehe printer_list)."},
        "path": {"type": "string", "description": "Pfad zur .gcode.3mf, relativ zum Workspace."},
        "patch": {"type": "boolean", "description": "printer_model_id auf N10 setzen (Kopie neben der Datei)."},
    }, "required": ["printer_id", "path"]},
    execute=_printer_precheck,
    category="3d",
)
