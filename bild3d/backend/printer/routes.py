"""REST der Drucker-Verwaltung unter `/api/modules/bild3d/printers` -- eigener Router (Zieldokument S4a).

Freigabe wie der Rest des Moduls: `module.bild3d` (admin_only), zweite Prüfung hier wie `routes.py` `_who`
(falls der Router je anders eingehängt wird). Drucker sind an einen Nutzer (feste user_id) gebunden -- nie
projektgebunden wie die Aufträge, weil ein Drucker im Haus steht und nicht zu einem Workspace gehört.

Prüfung, Druckstart und Steuerung stehen in `routes_print.py` (Start nur mit Login-Sitzung, `confirm=true` UND grüner
Vor-Druck-Prüfung). Ein Agent hat dafür kein Werkzeug (`tools.py`, Weg a).
"""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, Response, status

from .. import clock
from ..errors import Bild3dError
from ..images import read_regular_file
from ..paths import resolve_inside
from . import camera, client, credentials, ftps, net_guard, store, tunnel6000
from .routes_common import (CAPABILITY, SessionWho, Who, _access_code_or_400, _err, _owned_or_404,  # noqa: F401
                            _who, _who_session, _workspace)

router = APIRouter()
MAX_UPLOAD_BYTES = tunnel6000.MAX_UPLOAD_BYTES
TRANSPORTS = ("tunnel", "ftps")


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


from .routes_print import router as _print_router  # noqa: E402 -- Prüfung/Druck/Steuerung, eigene Datei

router.include_router(_print_router)
