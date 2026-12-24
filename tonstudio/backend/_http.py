"""Gemeinsames der REST-Routen: Anmeldung, Projekt-Prüfung, Fehler-Antworten."""
from __future__ import annotations

import json
import os
from typing import Annotated, BinaryIO

from fastapi import Depends, Request, status
from fastapi.responses import FileResponse
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from hydrahive.api.middleware.auth import require_auth
from hydrahive.api.middleware.errors import coded

from . import songs, storage
from .nofollow import reopen

Auth = Annotated[tuple[str, str], Depends(require_auth)]

# 100.000 Noten und 200.000 Ereignisse brauchen selbst mit den längsten Zahlen 13,3 MB.
MAX_SONG_BYTES = 16 * 1024 * 1024


def guard(user: str, project_id: str) -> None:
    if not storage.is_project_id(project_id) or not storage.user_can_access(user, project_id):
        raise coded(status.HTTP_404_NOT_FOUND, "project_not_found")


class OpenFileResponse(FileResponse):
    """Liefert eine geöffnete Datei und schließt sie danach. Was unter ihrem Namen liegt, spielt keine Rolle mehr."""
    def __init__(self, file: BinaryIO, **kwargs) -> None:
        super().__init__(reopen(file), stat_result=os.fstat(file.fileno()), **kwargs)
        self._file = file

    async def __call__(self, scope, receive, send) -> None:
        with self._file:
            await super().__call__(scope, receive, send)


def song_not_found():
    return coded(status.HTTP_404_NOT_FOUND, "song_not_found")


def format_unknown(e: songs.SongFormatError):
    return coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "song_format_unknown", message=str(e))


def version_conflict(e: songs.VersionConflict):
    return coded(status.HTTP_409_CONFLICT, "version_conflict", current=e.current)


def soundfont_missing(e: songs.SoundfontMissing):
    return coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "soundfont_missing", tracks=e.tracks)


def invalid_song(e: ValidationError):
    """Eine Ursache als lesbare Meldung: eigene Texte pur, sonst mit der Stelle davor. Genommen wird die am tiefsten
    liegende, denn bei Noten meldet pydantic zuerst „falsche Länge“ für die Form, die gar nicht gemeint war."""
    first = max(e.errors(include_url=False, include_input=False), key=lambda x: len(x["loc"]))
    own = (first.get("ctx") or {}).get("error")
    where = ".".join(str(p) for p in first["loc"] if "[" not in str(p))
    message = str(own) if own else f"{where}: {first['msg']}"
    return coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_song", message=message[:400])


def invalid_request(message: str):
    return coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_request", message=message)


async def song_body(request: Request, auth: Auth) -> dict:
    """Song aus der Anfrage. Die Größe zählt vor dem Einlesen: 60 MB JSON aus leeren Listen brauchen 3 GB Speicher,
    da kämen die Grenzen im Song-Modell zu spät. ``auth`` steht hier, damit ohne Anmeldung nichts gelesen wird."""
    def rejected(code: int, message: str):
        return coded(code, "invalid_song", message=message)

    too_large = f"Der Song ist zu groß (höchstens {MAX_SONG_BYTES // (1024 * 1024)} MB)"
    announced = request.headers.get("content-length", "")
    if announced.isdecimal() and int(announced) > MAX_SONG_BYTES:
        raise rejected(413, too_large)
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_SONG_BYTES:
            raise rejected(413, too_large)
    try:
        # Neben dem Event-Loop. json.loads gibt den GIL nicht frei, ganz ohne Pause geht es daher auch so nicht.
        body = await run_in_threadpool(json.loads, raw)
    except (ValueError, RecursionError) as e:
        raise rejected(422, "Die Anfrage ist kein gültiges JSON") from e
    if not isinstance(body, dict):
        raise rejected(422, "Die Anfrage enthält keinen Song")
    return body


SongBody = Annotated[dict, Depends(song_body)]


def song_or_404(project_id: str, song_id: str) -> dict:
    try:
        song = songs.get(project_id, song_id)
    except songs.SongFormatError as e:
        raise format_unknown(e) from e
    if song is None:
        raise song_not_found()
    return song
