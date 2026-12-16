"""Agentenwerkzeuge der Drucker-Anbindung: NUR lesend + vorbereitend (Zieldokument §4: „Agenten dürfen höchstens
vorbereiten und Status lesen“).

`printer_list`, `printer_status`, `printer_camera` (Standbild nach `bild3d/printer/` im Workspace): lesen.
`printer_upload`: lädt eine Datei aus dem Workspace auf den Drucker hoch, startet aber NICHTS. Ein Werkzeug
zum Druckstart gibt es absichtlich NICHT -- das geht nur über die Seite (`printer/routes.py` `start_print`)
mit `confirm=true` durch einen Menschen.

Freigabe über die eigene Capability `bild3d.printer` (admin_only, siehe `manifest.json`) -- getrennt von
`bild3d.agents` (E1a), weil Drucker-Zugriff ein eigenes Risiko ist (Netz, Geheimnis, Hardware).
"""
from __future__ import annotations

import asyncio
from pathlib import Path

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from ..errors import Bild3dError
from ..images import read_regular_file
from ..paths import printer_snaps_dir, relative_to_workspace, resolve_inside
from . import camera, client, credentials, net_guard, store, tunnel6000

CAPABILITY = "bild3d.printer"
MAX_UPLOAD_BYTES = tunnel6000.MAX_UPLOAD_BYTES


def _fail(err: Bild3dError) -> ToolResult:
    return ToolResult.fail(f"{err.code}: {err.text()}", code=err.code)


def _require_allowed(ctx: ToolContext) -> str:
    from hydrahive.access import check

    user_id = check.user_id_for(ctx.user_id)
    if not user_id:
        raise Bild3dError("bild3d_user_unknown")
    if not check.can_use_as(ctx.user_id, CAPABILITY):
        raise Bild3dError("bild3d_forbidden")
    return user_id


def _list(ctx: ToolContext) -> dict:
    user_id = _require_allowed(ctx)
    printers = store.list_owned(user_id)
    return {"printers": [{"id": p["id"], "name": p["name"], "host": p["host"], "model": p["model"],
                           "last_seen_at": p["last_seen_at"]} for p in printers]}


async def _printer_list(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        return ToolResult.ok(await asyncio.to_thread(_list, ctx))
    except Bild3dError as err:
        return _fail(err)


def _owned_or_fail(user_id: str, username: str, printer_id: str) -> dict:
    printer = store.get_owned(user_id, printer_id)
    if printer is None:
        raise Bild3dError("bild3d_printer_not_found")
    return printer


def _status(args: dict, ctx: ToolContext) -> dict:
    user_id = _require_allowed(ctx)
    printer_id = (args.get("printer_id") or "").strip()
    if not printer_id:
        raise Bild3dError("bild3d_printer_bad_input", "printer_id fehlt")
    printer = _owned_or_fail(user_id, ctx.user_id, printer_id)
    if not printer.get("last_status_json"):
        return {"id": printer_id, "status": None, "note": "noch kein Status eingetroffen (Poller läuft alle 30s)"}
    import json
    try:
        status = client.summarize(json.loads(printer["last_status_json"]), printer.get("model") or "")
    except ValueError:                                          # wie routes._view: kaputter Stand -> kein Status
        status = None
    return {"id": printer_id, "status": status, "last_seen_at": printer["last_seen_at"]}


async def _printer_status(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        return ToolResult.ok(await asyncio.to_thread(_status, args or {}, ctx))
    except Bild3dError as err:
        return _fail(err)


def _prepare_upload(args: dict, ctx: ToolContext) -> tuple[dict, bytes, str]:
    user_id = _require_allowed(ctx)
    printer_id = (args.get("printer_id") or "").strip()
    rel_path = args.get("path") or ""
    if not printer_id or not rel_path:
        raise Bild3dError("bild3d_printer_bad_input", "printer_id und path sind Pflicht")
    printer = _owned_or_fail(user_id, ctx.user_id, printer_id)
    workspace = Path(ctx.workspace).resolve()
    path = resolve_inside(workspace, rel_path)
    name = path.name
    if not net_guard.REMOTE_NAME.fullmatch(name):
        raise Bild3dError("bild3d_printer_bad_input", "nur .3mf/.gcode.3mf, Name aus Buchstaben, Ziffern, . _ - Leerzeichen")
    code = credentials.get_access_code(ctx.user_id, printer_id)
    if not code:
        raise Bild3dError("bild3d_printer_code_missing")
    # Review #504 M2: O_NOFOLLOW + fstat + gedeckeltes Lesen statt stat()+read_bytes() (Symlink-Tausch, Wachsen).
    try:
        data = read_regular_file(path, MAX_UPLOAD_BYTES)
    except Bild3dError as err:
        raise Bild3dError("bild3d_printer_file_too_large" if err.code == "bild3d_bad_image" else err.code) from None
    return printer, data, code


async def _printer_upload(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        printer, data, code = await asyncio.to_thread(_prepare_upload, args or {}, ctx)
    except Bild3dError as err:
        return _fail(err)
    name = Path(args["path"]).name
    try:
        result, fingerprint = await tunnel6000.upload(host=printer["host"], serial=printer["serial"],
                                                      password=code, known_fingerprint=printer["cert_fingerprint"],
                                                      remote_name=name, data=data)
    except Bild3dError as err:
        return _fail(err)
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        store.update(printer["id"], cert_fingerprint=fingerprint)
    return ToolResult.ok({
        "ok": True, "remote_name": name, **result,
        "note": ("Die Datei liegt jetzt im internen Speicher des Druckers (TCP :6000); es wurde keine Aktion am "
                 "Drucker ausgelöst. Vor einem Druck erst printer_precheck, danach braucht es das ausdrückliche Ja "
                 "des Nutzers."),
    })


def _prepare_camera(args: dict, ctx: ToolContext) -> tuple[dict, str]:
    user_id = _require_allowed(ctx)
    printer_id = (args.get("printer_id") or "").strip()
    if not printer_id:
        raise Bild3dError("bild3d_printer_bad_input", "printer_id fehlt")
    printer = _owned_or_fail(user_id, ctx.user_id, printer_id)
    code = credentials.get_access_code(ctx.user_id, printer_id)
    if not code:
        raise Bild3dError("bild3d_printer_code_missing")
    return printer, code


def _save_snapshot(workspace: Path, data: bytes) -> Path:
    """Exklusiv anlegen (`O_EXCL|O_NOFOLLOW`) in `bild3d/printer/`, nie über eine vorhandene Datei oder einen Link."""
    import os
    import time

    folder = printer_snaps_dir(workspace)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    for n in range(1, 50):
        path = folder / (f"kamera-{stamp}.jpg" if n == 1 else f"kamera-{stamp}-{n}.jpg")
        try:
            fd = os.open(path, flags, 0o644)
        except FileExistsError:
            continue
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        return path
    raise Bild3dError("bild3d_post_failed", "zu viele Kamerabilder in derselben Sekunde")


async def _printer_camera(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        printer, code = await asyncio.to_thread(_prepare_camera, args or {}, ctx)
        data, fingerprint = await camera.snapshot(host=printer["host"], serial=printer["serial"], password=code,
                                                   known_fingerprint=printer["cert_fingerprint"])
        if fingerprint and fingerprint != printer["cert_fingerprint"]:
            store.update(printer["id"], cert_fingerprint=fingerprint)
        workspace = Path(ctx.workspace)
        path = await asyncio.to_thread(_save_snapshot, workspace, data)
    except Bild3dError as err:
        return _fail(err)
    return ToolResult.ok({"ok": True, "output_file": str(path),
                          "path": relative_to_workspace(workspace, path), "bytes": len(data)})


PRINTER_LIST = Tool(
    name="printer_list",
    description="Listet die eigenen Bambu-Drucker (nur lesen).",
    schema={"type": "object", "properties": {}},
    execute=_printer_list,
    category="3d",
)

PRINTER_STATUS = Tool(
    name="printer_status",
    description="Liest den zuletzt bekannten Status eines eigenen Druckers: Zustand, Fortschritt, Restzeit, "
                "Schicht, Dateiname, Düse/Bett/Kammer, AMS-Slots (Material, Farbe, Rest-%, aktiv), Platte, Licht, "
                "Fehler/HMS mit deutschem Text. Kommt aus dem Poller (alle 30s), nicht live.",
    schema={"type": "object", "properties": {
        "printer_id": {"type": "string", "description": "ID des Druckers (siehe printer_list)."},
    }, "required": ["printer_id"]},
    execute=_printer_status,
    category="3d",
)

PRINTER_UPLOAD = Tool(
    name="printer_upload",
    description="Lädt eine .3mf/.gcode.3mf-Datei aus dem Workspace über den Datei-Tunnel (TCP :6000) in den "
                "internen Speicher eines eigenen Druckers (geht ohne SD-Karte). STARTET KEINEN DRUCK.",
    schema={"type": "object", "properties": {
        "printer_id": {"type": "string", "description": "ID des Druckers (siehe printer_list)."},
        "path": {"type": "string", "description": "Pfad zur Datei, relativ zum Workspace."},
    }, "required": ["printer_id", "path"]},
    execute=_printer_upload,
    category="3d",
)

PRINTER_CAMERA = Tool(
    name="printer_camera",
    description="Holt ein aktuelles Standbild der Druckerkamera (nur lesen) und legt es als JPEG im Workspace "
                "unter bild3d/printer/ ab; das Bild erscheint im Chat.",
    schema={"type": "object", "properties": {
        "printer_id": {"type": "string", "description": "ID des Druckers (siehe printer_list)."},
    }, "required": ["printer_id"]},
    execute=_printer_camera,
    category="3d",
)

PRINTER_TOOLS = [PRINTER_LIST, PRINTER_STATUS, PRINTER_UPLOAD, PRINTER_CAMERA]
