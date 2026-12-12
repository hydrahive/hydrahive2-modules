"""HA-Server-Routen — /api/modules/homeassistant/server/*  (nur mit Freigabe homeassistant.server_admin).

Lesen (Status, Preflight) darf jeder mit Modulzugriff; Einrichten, Steuern und
Entfernen nur mit server_admin. Geheimnisse (Admin-Passwort, Token) werden nie
ausgeliefert — das Passwort gibt es nur ueber den ausdruecklichen Knopf
"Zugangsdaten anzeigen" (eigene Route, nur server_admin, wird nicht gecacht).
"""
from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Response, status
from hydrahive.api.middleware.auth import require_auth
from hydrahive.api.middleware.errors import coded
from pydantic import BaseModel

from . import server_setup, server_store, server_vm
from .access import ServerAdmin

router = APIRouter(prefix="/server")

Auth = Annotated[tuple[str, str], Depends(require_auth)]

_ERRORS = {
    "ha_setup_busy": status.HTTP_409_CONFLICT,
    "ha_server_exists": status.HTTP_409_CONFLICT,
    "ha_server_not_ready": status.HTTP_409_CONFLICT,
    "ha_power_action_invalid": status.HTTP_400_BAD_REQUEST,
    "ha_core_too_old": status.HTTP_501_NOT_IMPLEMENTED,
}


def _map(exc: Exception):
    code = getattr(exc, "code", "ha_setup_unexpected")
    return coded(_ERRORS.get(code, status.HTTP_400_BAD_REQUEST), code, **getattr(exc, "params", {}))


@router.get("")
def get_server(_auth: Auth) -> dict:
    return {"server": server_store.public(server_store.get()), "busy": server_setup.is_running()}


@router.get("/preflight")
def preflight(_auth: Auth) -> dict:
    try:
        return server_vm.preflight()
    except server_vm.VMError as exc:
        raise _map(exc)


class SetupIn(BaseModel):
    activate: bool = True


@router.post("/setup", status_code=status.HTTP_202_ACCEPTED)
async def setup(admin: ServerAdmin, body: SetupIn) -> dict:
    try:
        rec = await server_setup.start_setup(_username(admin), activate=body.activate)
    except (server_setup.SetupError, server_vm.VMError) as exc:
        raise _map(exc)
    return {"server": server_store.public(rec)}


class PowerIn(BaseModel):
    action: str


@router.post("/power")
async def power(_admin: ServerAdmin, body: PowerIn) -> dict:
    try:
        return {"server": await server_setup.power(body.action)}
    except (server_setup.SetupError, server_vm.VMError) as exc:
        raise _map(exc)


@router.post("/activate")
def activate(_admin: ServerAdmin) -> dict:
    try:
        server_setup.activate_connection()
    except server_setup.SetupError as exc:
        raise _map(exc)
    return {"server": server_store.public(server_store.get())}


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def remove(_admin: ServerAdmin) -> Response:
    try:
        await server_setup.remove()
    except server_vm.VMError as exc:
        raise _map(exc)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/credentials")
def credentials(_admin: ServerAdmin, response: Response) -> dict:
    """Admin-Zugang zur HA-Oberflaeche (nur Benutzername + Passwort, nie der API-Token)."""
    rec = server_store.get()
    pw = server_store.secret(rec, "admin_pw_enc")
    if not rec or not pw:
        raise coded(status.HTTP_404_NOT_FOUND, "ha_no_credentials")
    response.headers["Cache-Control"] = "no-store"
    return {"username": rec["admin_user"], "password": pw}


def _username(principal) -> str:
    return getattr(principal, "username", None) or principal[0]
