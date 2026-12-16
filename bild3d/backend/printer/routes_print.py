"""Vor-Druck-Prüfung (D2), Druckstart (D3) und Steuerung (D4) unter `/api/modules/bild3d/printers/{id}/…`.

Weg a (Buddy, fest): Es gibt KEIN Agenten-Werkzeug zum Starten. `/print` braucht eine Login-Sitzung (kein API-Key,
kein `?token=`, Review #504 M1), `confirm=true` UND eine grüne Prüfung. Die Route prüft selbst: sie liest die Datei
aus dem Workspace, holt den Status LIVE, prüft genau diese Bytes und lädt genau diese Bytes über :6000 hoch. Ein
Prüf-Token von früher wird nicht angenommen -- zwischen Prüfung und Start kann jemand Spulen tauschen.
Rot = nichts wird hochgeladen, nichts gesendet (409 `bild3d_printer_precheck_failed` mit der Problemliste).
"""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded

from ..errors import Bild3dError
from ..paths import relative_to_workspace, resolve_inside
from . import client, job, store, tunnel6000
from .routes_common import SessionWho, Who, _access_code_or_400, _err, _owned_or_404, _workspace

router = APIRouter()


def _file_from_body(who: AuthPrincipal, body: dict):
    project_id = (body.get("project_id") or "").strip()
    if not project_id or not body.get("path"):
        _err(Bild3dError("bild3d_printer_bad_input", "project_id und path sind Pflicht"))
    workspace = _workspace(who, project_id)
    try:
        path = resolve_inside(workspace, body.get("path") or "")
        name = job.check_name(path)
    except Bild3dError as exc:
        _err(exc)
    return workspace, path, name


async def _read(path) -> bytes:
    try:
        return await asyncio.to_thread(job.read_slice, path)
    except Bild3dError as exc:
        _err(exc)


async def _live_check(printer: dict, code: str, data: bytes) -> dict:
    try:
        return await job.check_live(printer, code, data)
    except Bild3dError as exc:
        _err(exc, status_code=status.HTTP_502_BAD_GATEWAY)


@router.post("/printers/{printer_id}/precheck")
async def precheck(printer_id: str, body: dict, who: Who) -> dict:
    """Prüft eine `.gcode.3mf` aus dem Workspace gegen den Drucker, wie er JETZT ist (nur lesen).

    `body`: `project_id`, `path`, optional `patch=true` -> steht `printer_model_id` nicht auf N10, wird eine gepatchte
    Kopie `<name>_n10.gcode.3mf` neben der Datei angelegt und DIESE geprüft (`patched_path` in der Antwort)."""
    printer = _owned_or_404(who, printer_id)
    code = _access_code_or_400(who, printer)
    workspace, path, name = _file_from_body(who, body)
    data = await _read(path)
    patched = None
    if body.get("patch") is True:
        try:
            data, patched = await asyncio.to_thread(job.maybe_patch, path, data)
        except Bild3dError as exc:
            _err(exc)
    result = await _live_check(printer, code, data)
    out_path = patched or path
    return {**result, "file": out_path.name, "path": relative_to_workspace(workspace, out_path),
            "patched_path": relative_to_workspace(workspace, patched) if patched else None}


@router.post("/printers/{printer_id}/print")
async def start_print(printer_id: str, body: dict, who: SessionWho) -> dict:
    """Druckstart NUR mit Login-Sitzung, `confirm=true` und grüner Live-Prüfung derselben Datei.

    `body`: `confirm` (muss `true` sein), `project_id`, `path` (`.gcode.3mf` im Workspace), optional
    `bed_leveling` (Standard `true`). Ablauf: prüfen -> bei Grün über :6000 hochladen -> `print.project_file`."""
    printer = _owned_or_404(who, printer_id)
    if body.get("confirm") is not True:
        _err(Bild3dError("bild3d_printer_confirm_required"))
    code = _access_code_or_400(who, printer)
    _workspace_dir, path, name = _file_from_body(who, body)
    data = await _read(path)
    result = await _live_check(printer, code, data)
    if not result["ok"]:
        raise coded(status.HTTP_409_CONFLICT, "bild3d_printer_precheck_failed", problems=result["problems"])
    try:
        upload, fingerprint = await tunnel6000.upload(host=printer["host"], serial=printer["serial"], password=code,
                                                      known_fingerprint=printer["cert_fingerprint"],
                                                      remote_name=name, data=data)
        fingerprint = await client.start_print(
            host=printer["host"], serial=printer["serial"], password=code,
            known_fingerprint=fingerprint or printer["cert_fingerprint"], remote_file=name,
            ams_mapping=result["ams_mapping"], ams_mapping2=result["ams_mapping2"], bed_type=result["bed_type"],
            bed_leveling=body.get("bed_leveling") is not False)
    except Bild3dError as exc:
        _err(exc, status_code=status.HTTP_502_BAD_GATEWAY)
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        store.update(printer_id, cert_fingerprint=fingerprint)
    return {"ok": True, "remote_name": name, "url": f"brtc://emmc/{name}", "ams_mapping": result["ams_mapping"],
            "bed_type": result["bed_type"], "upload": upload, "notes": result["notes"]}


async def _control(printer_id: str, who: AuthPrincipal, fn) -> dict:
    printer = _owned_or_404(who, printer_id)
    code = _access_code_or_400(who, printer)
    try:
        fingerprint = await fn(host=printer["host"], serial=printer["serial"], password=code,
                                known_fingerprint=printer["cert_fingerprint"])
    except Bild3dError as exc:
        _err(exc, status_code=status.HTTP_502_BAD_GATEWAY)
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        store.update(printer_id, cert_fingerprint=fingerprint)
    return {"ok": True}


@router.post("/printers/{printer_id}/pause")
async def pause(printer_id: str, who: SessionWho) -> dict:
    return await _control(printer_id, who, client.pause_print)


@router.post("/printers/{printer_id}/resume")
async def resume(printer_id: str, who: SessionWho) -> dict:
    return await _control(printer_id, who, client.resume_print)


@router.post("/printers/{printer_id}/stop")
async def stop(printer_id: str, who: SessionWho) -> dict:
    return await _control(printer_id, who, client.stop_print)
