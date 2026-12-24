"""Export-Paket: Mix und Einzelspuren in Stücken annehmen, daraus wird ein ZIP. Liste, Herunterladen und Löschen: routes_exports.py."""
from __future__ import annotations

import time
from typing import Annotated, Literal

from fastapi import APIRouter, Path, Request
from pydantic import Field
from starlette.requests import ClientDisconnect

from hydrahive.api.middleware.errors import coded

from . import export_package, exports
from ._http import Auth, guard
from .export_orders import Package, PackageInfo
from .export_parts import Goal, add_part
from .routes_exports import rejected

router = APIRouter()
BASE = "/projects/{project_id}/packages"


class PackageIn(PackageInfo):
    song_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    name: str = Field(default="", max_length=200)
    audio: Literal["wav", "flac"]
    bits: Literal[16, 24] = 24
    sample_rate: Literal[44100, 48000]
    frames: int = Field(ge=1)          # jede Datei ist gleich lang


@router.post(BASE)
def begin(project_id: str, body: PackageIn, auth: Auth) -> dict:
    guard(auth[0], project_id)
    order = Package(**body.model_dump() | {"name": exports.clean(body.name) or "Mixdown"}, created_by=auth[0], started=time.time())
    try:
        return {"export_id": exports.begin(project_id, order), "part_bytes": exports.PART_BYTES, "paths": export_package.paths(order)}
    except exports.ExportError as e:
        raise rejected(e) from e


@router.put(BASE + "/{export_id}/files/{i}/parts/{n}")
async def put_part(project_id: str, export_id: str, i: Annotated[int, Path(ge=0)], n: Annotated[int, Path(ge=0)], request: Request, auth: Auth) -> dict:
    """Rohdaten der Datei ``i`` aus ``files``, wie bei einem einzelnen Export"""
    guard(auth[0], project_id)
    try:
        goal = Goal(project_id, export_id, auth[0], Package, i)
        got = await add_part(goal, n, request.headers.get("content-length", ""), request.stream())
    except exports.ExportError as e:
        raise rejected(e) from e
    except ClientDisconnect as e:
        raise coded(400, "invalid_request", message="Die Verbindung brach ab") from e
    return {"received_bytes": got}


@router.put(BASE + "/{export_id}/score")
async def put_score(project_id: str, export_id: str, request: Request, auth: Auth) -> dict:
    """MIDI-Datei als Rohdaten, freiwillig"""
    guard(auth[0], project_id)
    try:
        return {"bytes": await export_package.put_score(project_id, export_id, auth[0], request.stream())}
    except exports.ExportError as e:
        raise rejected(e) from e
    except ClientDisconnect as e:
        raise coded(400, "invalid_request", message="Die Verbindung brach ab") from e


@router.post(BASE + "/{export_id}/finish")
async def finish(project_id: str, export_id: str, auth: Auth) -> exports.Entry:
    """Darf wiederholt werden, solange noch gepackt wird oder das Paket fertig ist."""
    guard(auth[0], project_id)
    try:
        return await export_package.finish(project_id, export_id, auth[0])
    except exports.ExportError as e:
        raise rejected(e) from e
