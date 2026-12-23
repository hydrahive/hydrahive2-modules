"""Gemeinsames der REST-Routen: Anmeldung, Projekt-Prüfung, Fehler-Antworten."""
from __future__ import annotations

from typing import Annotated

from fastapi import Depends, status
from pydantic import ValidationError

from hydrahive.api.middleware.auth import require_auth
from hydrahive.api.middleware.errors import coded

from . import songs, storage

Auth = Annotated[tuple[str, str], Depends(require_auth)]


def guard(user: str, project_id: str) -> None:
    if not storage.is_project_id(project_id) or not storage.user_can_access(user, project_id):
        raise coded(status.HTTP_404_NOT_FOUND, "project_not_found")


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


def song_or_404(project_id: str, song_id: str) -> dict:
    try:
        song = songs.get(project_id, song_id)
    except songs.SongFormatError as e:
        raise format_unknown(e) from e
    if song is None:
        raise song_not_found()
    return song
