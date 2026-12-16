"""REST der Drucker-Verwaltung unter `/api/modules/bild3d/printers` -- eigener Router (Zieldokument S4a).

Freigabe wie der Rest des Moduls: `module.bild3d` (admin_only), zweite Prüfung hier wie `routes.py` `_who`
(falls der Router je anders eingehängt wird). Drucker sind an einen Nutzer (feste user_id) gebunden -- nie
projektgebunden wie die Aufträge, weil ein Drucker im Haus steht und nicht zu einem Workspace gehört.

Druckstart ist absichtlich streng: `confirm=true` UND Datei UND Platte müssen explizit mitgegeben werden. Ein
Agent hat dafür kein Werkzeug (`tools.py`) -- diese Route ist nur über die (künftige) Seite erreichbar.
"""
from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from hydrahive.api.middleware.auth import AuthPrincipal, require_principal_or_query, require_session_principal
from hydrahive.api.middleware.errors import coded

from .. import clock
from ..errors import Bild3dError
from ..images import read_regular_file
from ..paths import resolve_inside
from . import camera, client, credentials, ftps, net_guard, store, tunnel6000

router = APIRouter()
CAPABILITY = "module.bild3d"
MAX_UPLOAD_BYTES = tunnel6000.MAX_UPLOAD_BYTES
TRANSPORTS = ("tunnel", "ftps")


def _who(principal: Annotated[AuthPrincipal, Depends(require_principal_or_query)]) -> AuthPrincipal:
    from hydrahive.access import check

    if check.level(user_id=principal.user_id, role=principal.role, capability=CAPABILITY) is None:
        raise coded(status.HTTP_403_FORBIDDEN, "capability_denied", capability=CAPABILITY)
    return principal


Who = Annotated[AuthPrincipal, Depends(_who)]


def _who_session(principal: Annotated[AuthPrincipal, Depends(require_session_principal)]) -> AuthPrincipal:
    """Wie `_who`, aber NUR mit Login-Sitzung (JWT): kein API-Key, kein `?token=`.

    Für alles, was den Drucker physisch bewegt oder Dateien auf ihn schiebt (Druck, Fortsetzen, Pause, Stopp,
    Upload). Sicherheits-Review PR #504, M1: Ein Agent mit einem Credential-Profil auf die eigene HydraHive-API
    (fetch_url) käme sonst mit `confirm=true` doch zum Druckstart. `confirm` schützt nur vor Versehen.
    """
    return _who(principal)


SessionWho = Annotated[AuthPrincipal, Depends(_who_session)]


def _err(err: Bild3dError, *, status_code: int = status.HTTP_400_BAD_REQUEST):
    raise coded(status_code, err.code) from None


def _view(p: dict, *, with_code_state: bool = True) -> dict:
    out = {
        "id": p["id"], "name": p["name"], "host": p["host"], "serial": p["serial"], "model": p["model"],
        "created_at": p["created_at"], "last_seen_at": p["last_seen_at"],
    }
    if with_code_state:
        out["has_access_code"] = credentials.has_access_code(p["owner_username"], p["id"])
    if p.get("last_status_json"):
        import json
        try:
            out["status"] = client.summarize(json.loads(p["last_status_json"]), p.get("model") or "")
        except ValueError:
            out["status"] = None
    return out


def _owned_or_404(who: AuthPrincipal, printer_id: str) -> dict:
    printer = store.get_owned(who.user_id, printer_id)
    if printer is None:
        raise coded(status.HTTP_404_NOT_FOUND, "bild3d_printer_not_found")
    return printer


def _workspace(who: AuthPrincipal, project_id: str) -> Path:
    """Workspace des Projekts, nur für Mitglieder; sonst 404 (auch bei ungültiger Kennung) -- wie `routes.py`."""
    from hydrahive.projects._config_io import list_for_user
    from hydrahive.projects._paths import ensure_workspace

    if not any(p.get("id") == project_id for p in list_for_user(who.username)):
        raise coded(status.HTTP_404_NOT_FOUND, "project_not_found")
    return ensure_workspace(project_id).resolve()


@router.get("/printers")
def list_printers(who: Who) -> list[dict]:
    return [_view(p) for p in store.list_owned(who.user_id)]


@router.post("/printers")
def create_printer(body: dict, who: Who) -> dict:
    name = (body.get("name") or "").strip()
    host = (body.get("host") or "").strip()
    serial = (body.get("serial") or "").strip()
    model = (body.get("model") or "").strip()
    access_code = body.get("access_code") or ""
    if not name or not host or not serial:
        _err(Bild3dError("bild3d_printer_bad_input", "name, host und serial sind Pflicht"))
    if not net_guard.SERIAL.fullmatch(serial) or len(name) > 80 or len(model) > 40:
        _err(Bild3dError("bild3d_printer_bad_input", "Seriennummer nur Buchstaben/Ziffern; Name ≤ 80, Modell ≤ 40"))
    try:
        net_guard.validate_host_for_setup(host)
    except Bild3dError as exc:
        _err(exc)
    printer_id = store.create(owner=who.user_id, owner_username=who.username, name=name, host=host,
                               serial=serial, model=model)
    if access_code:
        ok, err = credentials.set_access_code(who.username, printer_id, host, access_code)
        if not ok:
            store.delete_owned(who.user_id, printer_id)
            _err(Bild3dError(err or "bild3d_printer_code_save_failed"))
    return _view(store.get_owned(who.user_id, printer_id))


@router.patch("/printers/{printer_id}")
def update_printer(printer_id: str, body: dict, who: Who) -> dict:
    printer = _owned_or_404(who, printer_id)
    fields: dict = {}
    if "name" in body:
        fields["name"] = (body["name"] or "").strip() or printer["name"]
    if "host" in body:
        host = (body["host"] or "").strip()
        try:
            net_guard.validate_host_for_setup(host)
        except Bild3dError as exc:
            _err(exc)
        fields["host"] = host
    if "model" in body:
        fields["model"] = (body["model"] or "").strip()
    if fields:
        store.update(printer_id, **fields)
    access_code = body.get("access_code")
    if access_code:
        ok, err = credentials.set_access_code(who.username, printer_id, fields.get("host", printer["host"]),
                                               access_code)
        if not ok:
            _err(Bild3dError(err or "bild3d_printer_code_save_failed"))
    return _view(store.get_owned(who.user_id, printer_id))


@router.delete("/printers/{printer_id}")
def delete_printer(printer_id: str, who: Who) -> dict:
    _owned_or_404(who, printer_id)
    credentials.delete_access_code(who.username, printer_id)
    store.delete_owned(who.user_id, printer_id)
    return {"ok": True}


def _access_code_or_400(who: AuthPrincipal, printer: dict) -> str:
    code = credentials.get_access_code(who.username, printer["id"])
    if not code:
        _err(Bild3dError("bild3d_printer_code_missing"))
    return code


@router.post("/printers/{printer_id}/test")
async def test_connection(printer_id: str, who: Who) -> dict:
    printer = _owned_or_404(who, printer_id)
    code = _access_code_or_400(who, printer)
    try:
        raw, fingerprint = await client.fetch_status(host=printer["host"], serial=printer["serial"],
                                                       password=code, known_fingerprint=printer["cert_fingerprint"])
    except Bild3dError as exc:
        _err(exc, status_code=status.HTTP_502_BAD_GATEWAY)
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        store.update(printer_id, cert_fingerprint=fingerprint)
    import json
    store.update(printer_id, last_status_json=json.dumps(raw)[:200_000], last_seen_at=clock.now())
    return {"ok": True, "status": client.summarize(raw, printer.get("model") or "")}


@router.get("/printers/{printer_id}/status")
def get_status(printer_id: str, who: Who) -> dict:
    printer = _owned_or_404(who, printer_id)
    return _view(printer)


@router.get("/printers/{printer_id}/camera")
async def camera_snapshot(printer_id: str, who: Who) -> Response:
    """Ein JPEG-Standbild der Druckerkamera (nur lesen, nie dauerhaft gestreamt). Token auch als Query (`<img>`)."""
    printer = _owned_or_404(who, printer_id)
    code = _access_code_or_400(who, printer)
    try:
        data, fingerprint = await camera.snapshot(host=printer["host"], serial=printer["serial"], password=code,
                                                   known_fingerprint=printer["cert_fingerprint"])
    except Bild3dError as exc:
        _err(exc, status_code=status.HTTP_502_BAD_GATEWAY)
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        store.update(printer_id, cert_fingerprint=fingerprint)
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@router.post("/printers/{printer_id}/upload")
async def upload_file(printer_id: str, body: dict, who: SessionWho) -> dict:
    """Lädt eine Datei AUS DEM PROJEKT-WORKSPACE (eigene Pfadprüfung, kein `..`, kein Symlink) auf den Drucker.

    `body`: `project_id` (Mitgliedschaft wird geprüft), `path` (relativ zum Workspace, `.3mf`/`.gcode.3mf`) und
    optional `transport`: `tunnel` (Standard, TCP :6000 in den internen Speicher, geht ohne SD-Karte) oder `ftps`
    (Port 990, nur Drucker mit SD-Karte).
    """
    printer = _owned_or_404(who, printer_id)
    code = _access_code_or_400(who, printer)
    project_id = (body.get("project_id") or "").strip()
    rel_path = body.get("path") or ""
    if not project_id:
        _err(Bild3dError("bild3d_printer_bad_input", "project_id fehlt"))
    workspace = _workspace(who, project_id)
    try:
        path = resolve_inside(workspace, rel_path)
    except Bild3dError as exc:
        _err(exc)
    name = path.name
    if not name.lower().endswith((".3mf", ".gcode.3mf")):
        _err(Bild3dError("bild3d_printer_bad_input", "nur .3mf oder .gcode.3mf"))
    if not net_guard.REMOTE_NAME.fullmatch(name):
        _err(Bild3dError("bild3d_printer_bad_input", "Dateiname: nur Buchstaben, Ziffern, . _ - und Leerzeichen"))
    # M2: O_NOFOLLOW + fstat + gedeckeltes Lesen (kein Symlink-Tausch zwischen Prüfung und Lesen), nicht im Event-Loop.
    try:
        data = await asyncio.to_thread(read_regular_file, path, MAX_UPLOAD_BYTES)
    except Bild3dError:
        _err(Bild3dError("bild3d_printer_file_too_large"))
    transport = body.get("transport") or "tunnel"
    if transport not in TRANSPORTS:
        _err(Bild3dError("bild3d_printer_bad_input", "transport: tunnel oder ftps"))
    kw = dict(host=printer["host"], serial=printer["serial"], password=code,
              known_fingerprint=printer["cert_fingerprint"], remote_name=name, data=data)
    try:
        if transport == "ftps":      # nur für Drucker MIT SD-Karte; der H3C ohne SD antwortet 553
            fingerprint, result = await ftps.upload(**kw), {"storage": "sdcard"}
        else:
            result, fingerprint = await tunnel6000.upload(**kw)
    except Bild3dError as exc:
        _err(exc, status_code=status.HTTP_502_BAD_GATEWAY)
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        store.update(printer_id, cert_fingerprint=fingerprint)
    return {"ok": True, "remote_name": name, "transport": transport, **result}


@router.post("/printers/{printer_id}/print")
async def start_print(printer_id: str, body: dict, who: SessionWho) -> dict:
    """Druckstart NUR mit `confirm=true` und Angabe von Datei und Platte -- menschliche Bestätigung Pflicht."""
    printer = _owned_or_404(who, printer_id)
    if body.get("confirm") is not True:
        _err(Bild3dError("bild3d_printer_confirm_required"))
    remote_file = (body.get("remote_file") or "").strip()
    plate_gcode = (body.get("plate_gcode") or "").strip()
    if not remote_file or not plate_gcode:
        _err(Bild3dError("bild3d_printer_confirm_required", "Datei und Platte sind Pflicht"))
    if not net_guard.REMOTE_NAME.fullmatch(remote_file) or not net_guard.PLATE_GCODE.fullmatch(plate_gcode):
        _err(Bild3dError("bild3d_printer_bad_input", "Datei- oder Plattenangabe ungültig"))
    code = _access_code_or_400(who, printer)
    try:
        fingerprint = await client.start_print(host=printer["host"], serial=printer["serial"], password=code,
                                                 known_fingerprint=printer["cert_fingerprint"],
                                                 remote_file=remote_file, plate_gcode=plate_gcode,
                                                 use_ams=bool(body.get("use_ams")))
    except Bild3dError as exc:
        _err(exc, status_code=status.HTTP_502_BAD_GATEWAY)
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        store.update(printer_id, cert_fingerprint=fingerprint)
    return {"ok": True}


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
