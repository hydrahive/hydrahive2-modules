"""Tonstudio — ältere Stände eines Songs: auflisten, benennen, zurückholen (SPEC-STUDIO.md §4)."""
from __future__ import annotations

from fastapi import APIRouter, status
from pydantic import BaseModel, Field, ValidationError

from hydrahive.api.middleware.errors import coded

from . import _http, songs

router = APIRouter()
BASE = "/projects/{project_id}/songs/{song_id}/versions"


class VersionLabelIn(BaseModel):
    name: str = Field(default="", max_length=120)


class VersionRestoreIn(BaseModel):
    expected_version: int


def _version_not_found():
    return coded(status.HTTP_404_NOT_FOUND, "version_not_found")


@router.get(BASE)
def list_versions(project_id: str, song_id: str, auth: _http.Auth) -> list[dict]:
    _http.guard(auth[0], project_id)
    _http.song_or_404(project_id, song_id)
    return songs.list_versions(project_id, song_id)


@router.post(BASE + "/{version}/label")
def label_version(project_id: str, song_id: str, version: int, body: VersionLabelIn, auth: _http.Auth) -> dict:
    """Stand benennen (leer = Name entfernen). Benannte Stände werden nie ausgedünnt."""
    _http.guard(auth[0], project_id)
    _http.song_or_404(project_id, song_id)
    try:
        found = songs.label_version(project_id, song_id, version, body.name)
    except songs.SongFormatError as e:
        raise _http.format_unknown(e) from e
    if not found:
        raise _version_not_found()
    return {"ok": True}


@router.post(BASE + "/{version}/restore")
def restore_version(project_id: str, song_id: str, version: int, body: VersionRestoreIn, auth: _http.Auth) -> dict:
    """Alten Stand als neue Version speichern. Der bisherige bleibt in der Liste.
    ``soundfonts_replaced`` nennt Spuren, deren Klangbank fehlt und die jetzt die mitgelieferte benutzen."""
    _http.guard(auth[0], project_id)
    _http.song_or_404(project_id, song_id)
    try:
        song = songs.restore_version(project_id, song_id, version, expected_version=body.expected_version)
    except songs.VersionConflict as e:
        raise _http.version_conflict(e) from e
    except songs.SoundfontMissing as e:
        raise _http.soundfont_missing(e) from e
    except songs.SongFormatError as e:
        raise _http.format_unknown(e) from e
    except ValidationError as e:
        raise _http.invalid_song(e) from e
    if song is None:
        raise _version_not_found()
    return song
