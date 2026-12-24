"""Mixdown: Der Browser rendert und schickt den Klang in Stücken, hier entsteht die Datei zum Herunterladen."""
from __future__ import annotations

import os
import re
import time
from typing import Annotated, BinaryIO

from fastapi import APIRouter, Depends, Path, Request
from fastapi.responses import FileResponse
from pydantic import Field
from starlette.concurrency import run_in_threadpool
from starlette.requests import ClientDisconnect

from hydrahive.api.middleware.auth import AuthPrincipal, require_principal_or_query
from hydrahive.api.middleware.errors import coded

from . import export_convert, exports
from ._http import Auth, guard
from .export_parts import add_part
from .nofollow import reopen

router = APIRouter()
BASE = "/projects/{project_id}/exports"
MEDIA_TYPES = {"wav": "audio/wav", "flac": "audio/flac", "mp3": "audio/mpeg"}


def rejected(e: exports.ExportError):
    return coded(e.status, e.code, message=str(e), **e.params)


class ExportIn(exports.Settings):
    song_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    frames: int = Field(ge=1)


@router.post(BASE)
def begin(project_id: str, body: ExportIn, auth: Auth) -> dict:
    guard(auth[0], project_id)
    order = exports.Order(**body.model_dump() | {"name": exports.clean(body.name) or "Mixdown"}, created_by=auth[0], started=time.time())
    try:
        return {"export_id": exports.begin(project_id, order), "part_bytes": exports.PART_BYTES}
    except exports.ExportError as e:
        raise rejected(e) from e


@router.put(BASE + "/{export_id}/parts/{n}")
async def put_part(project_id: str, export_id: str, n: Annotated[int, Path(ge=0)], request: Request, auth: Auth) -> dict:
    """Rohdaten: PCM s24le, stereo, verschachtelt, ohne Kopf"""
    guard(auth[0], project_id)
    try:
        got = await add_part(project_id, export_id, auth[0], n, request.headers.get("content-length", ""), request.stream())
    except exports.ExportError as e:
        raise rejected(e) from e
    except ClientDisconnect as e:
        raise coded(400, "invalid_request", message="Die Verbindung brach ab") from e
    return {"received_bytes": got}


@router.post(BASE + "/{export_id}/finish")
async def finish(project_id: str, export_id: str, auth: Auth) -> exports.Entry:
    """Darf wiederholt werden, etwa nach einer Zeitüberschreitung auf dem Weg."""
    guard(auth[0], project_id)
    try:
        return await export_convert.finish(project_id, export_id, auth[0])
    except exports.ExportError as e:
        raise rejected(e) from e


@router.get(BASE)
def list_exports(project_id: str, auth: Auth) -> list[exports.Entry]:
    guard(auth[0], project_id)
    return exports.listing(project_id)


def download_name(entry: exports.Entry) -> str:
    """Ohne Zeichen, die ein Betriebssystem in Dateinamen nicht mag"""
    stem = re.sub(r'[\\/:*?"<>|]', "_", exports.clean(entry.name))[:120].strip(" .")
    return f"{stem or 'Mixdown'}.{entry.format}"


class OpenFileResponse(FileResponse):
    """Liefert eine geöffnete Datei und schließt sie danach. Was unter ihrem Namen liegt, spielt keine Rolle mehr."""
    def __init__(self, file: BinaryIO, **kwargs) -> None:
        super().__init__(reopen(file), stat_result=os.fstat(file.fileno()), **kwargs)
        self._file = file

    async def __call__(self, scope, receive, send) -> None:
        with self._file:
            await super().__call__(scope, receive, send)


@router.get(BASE + "/{export_id}/file")
async def get_export(project_id: str, export_id: str, who: Annotated[AuthPrincipal, Depends(require_principal_or_query)]) -> FileResponse:
    """Nimmt auch ``?token=``, weil ein Download-Link keinen Authorization-Header setzen kann."""
    guard(who.username, project_id)
    found = await run_in_threadpool(exports.finished, project_id, export_id)
    if found is None:
        raise rejected(exports.not_found())
    file, entry = found
    return OpenFileResponse(file, media_type=MEDIA_TYPES[entry.format], filename=download_name(entry))


@router.delete(BASE + "/{export_id}")
def delete_export(project_id: str, export_id: str, auth: Auth) -> dict:
    guard(auth[0], project_id)
    try:
        exports.delete(project_id, export_id)
    except exports.ExportError as e:
        raise rejected(e) from e
    return {"ok": True}
