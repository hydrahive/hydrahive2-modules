"""Liedtext eines Songs: lesen, speichern, frühere Versionen lesen (SPEC.md §5.2)."""
from __future__ import annotations

import json

from fastapi import APIRouter, Request, status
from fastapi.concurrency import run_in_threadpool
from pydantic import ValidationError

from hydrahive.api.middleware.errors import coded

from . import lyrics
from ._http import Auth, guard, song_not_found

router = APIRouter()
BASE = "/projects/{project_id}/songs/{song_id}/lyrics"


def _unreadable():
    return coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "lyrics_unreadable")


def _invalid(message: str, code: int = 422):
    return coded(code, "invalid_lyrics", message=message)


@router.get(BASE)
def get_lyrics(project_id: str, song_id: str, auth: Auth) -> dict:
    """``{version, text}``. Ohne gespeicherten Text ist ``version`` 0."""
    guard(auth[0], project_id)
    try:
        found = lyrics.get(project_id, song_id)
    except lyrics.LyricsUnreadable as e:
        raise _unreadable() from e
    if found is None:
        raise song_not_found()
    return found


@router.put(BASE)
async def put_lyrics(project_id: str, song_id: str, request: Request, auth: Auth) -> dict:
    """``{expected_version, text}``, Antwort wie beim Lesen. Zugang und Größe zählen, bevor etwas ausgewertet wird."""
    guard(auth[0], project_id)
    raw = bytearray()
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > lyrics.MAX_BODY_BYTES:
            raise _invalid(f"Er ist zu lang (höchstens {lyrics.MAX_LYRICS} Zeichen)", 413)
    try:
        saved = await run_in_threadpool(lambda: lyrics.save(project_id, song_id, json.loads(raw)))
    except ValidationError as e:
        first = e.errors(include_url=False, include_input=False)[0]
        own = (first.get("ctx") or {}).get("error")
        where = ".".join(str(p) for p in first["loc"])
        raise _invalid(str(own or f"{where}: {first['msg']}")[:400]) from e
    except (ValueError, RecursionError) as e:
        raise _invalid("Die Anfrage ist kein gültiges JSON") from e
    except lyrics.LyricsConflict as e:
        raise coded(status.HTTP_409_CONFLICT, "lyrics_conflict", current=e.current) from e
    except lyrics.LyricsUnreadable as e:
        raise _unreadable() from e
    if saved is None:
        raise song_not_found()
    return saved


@router.get(BASE + "/versions")
def list_lyrics_versions(project_id: str, song_id: str, auth: Auth) -> list[dict]:
    """Neueste zuerst: ``{version, current, updated_at}``"""
    guard(auth[0], project_id)
    try:
        found = lyrics.listing(project_id, song_id)
    except lyrics.LyricsUnreadable as e:
        raise _unreadable() from e
    if found is None:
        raise song_not_found()
    return found


@router.get(BASE + "/versions/{version}")
def get_lyrics_version(project_id: str, song_id: str, version: int, auth: Auth) -> dict:
    guard(auth[0], project_id)
    try:
        found = lyrics.version(project_id, song_id, version)
    except lyrics.LyricsUnreadable as e:
        raise _unreadable() from e
    if found is None:
        raise coded(status.HTTP_404_NOT_FOUND, "version_not_found")
    return found
