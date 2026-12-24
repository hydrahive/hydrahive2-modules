"""Aufnahmen vom Mikrofon annehmen, in Stücken wie ein Export. Auflisten, umbenennen, löschen und abspielen: Routen der Bibliothek."""
from __future__ import annotations

import time
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Request
from pydantic import BaseModel, Field
from starlette.requests import ClientDisconnect

from hydrahive.api.middleware.errors import coded

from . import exports, recording_finish, recording_parts
from ._http import Auth, guard
from .export_parts import add_part
from .routes_exports import rejected

router = APIRouter()
BASE = "/projects/{project_id}/recordings"


class RecordingIn(BaseModel):
    name: str = Field(default="", max_length=200)
    channels: Literal[1, 2]
    sample_rate: int = Field(ge=8000, le=96_000)          # die echte Rate des Geräts
    frames: int = Field(ge=1)                             # Werte je Kanal


@router.post(BASE)
def begin(project_id: str, body: RecordingIn, auth: Auth) -> dict:
    guard(auth[0], project_id)
    order = recording_parts.RecordingOrder(**body.model_dump() | {"name": exports.clean(body.name) or "Aufnahme"}, created_by=auth[0], started=time.time())
    try:
        return {"recording_id": recording_parts.begin(project_id, order), "part_bytes": exports.PART_BYTES}
    except exports.ExportError as e:
        raise rejected(e) from e


@router.put(BASE + "/{recording_id}/parts/{n}")
async def put_part(project_id: str, recording_id: str, n: Annotated[int, Path(ge=0)], request: Request, auth: Auth) -> dict:
    """Rohdaten: PCM s24le, bei zwei Kanälen verschachtelt, ohne Kopf"""
    guard(auth[0], project_id)
    try:
        goal = recording_parts.RecordingGoal(project_id, recording_id, auth[0])
        got = await add_part(goal, n, request.headers.get("content-length", ""), request.stream())
    except exports.ExportError as e:
        raise rejected(e) from e
    except ClientDisconnect as e:
        raise coded(400, "invalid_request", message="Die Verbindung brach ab") from e
    return {"received_bytes": got}


@router.post(BASE + "/{recording_id}/finish")
async def finish(project_id: str, recording_id: str, auth: Auth) -> dict:
    """``source_rel``, ``name`` und ``duration``. Darf wiederholt werden, etwa nach einem Verbindungsabriss."""
    guard(auth[0], project_id)
    try:
        return await recording_finish.finish(project_id, recording_id, auth[0])
    except exports.ExportError as e:
        raise rejected(e) from e


@router.delete(BASE + "/{recording_id}")
def delete_recording(project_id: str, recording_id: str, auth: Auth) -> dict:
    """Abbrechen. War sie gerade schon fertig, verschwindet auch die fertige Aufnahme."""
    guard(auth[0], project_id)
    try:
        recording_parts.delete(project_id, recording_id)
    except exports.ExportError as e:
        raise rejected(e) from e
    return {"ok": True}
