"""Tonstudio — REST unter /api/modules/tonstudio (SPEC.md §8).

Alle Projekt-Routen prüfen Mitgliedschaft (fremdes oder unbekanntes Projekt → 404). Die Modul-Freigabe
``module.tonstudio`` setzt der Kern beim Einhängen (api/main.py mount_module_routers).
"""
from __future__ import annotations

import mimetypes
from typing import Annotated

from fastapi import APIRouter, Depends, File, Query, UploadFile, status
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ValidationError

from hydrahive.api.middleware.auth import AuthPrincipal, require_principal_or_query
from hydrahive.api.middleware.errors import coded

from . import generate, library, providers, recordings, routes_exports, routes_lyrics, routes_packages, routes_produce, routes_proposals, routes_recordings, routes_rules, routes_scores, routes_sound, routes_versions, songs, storage
from ._http import (
    Auth, OpenFileResponse, SongBody, guard, invalid_request, invalid_song, song_not_found, song_or_404, soundfont_missing,
    version_conflict)
from .source_check import check_sources

router = APIRouter()
router.include_router(routes_versions.router)
router.include_router(routes_sound.router)
router.include_router(routes_scores.router)
router.include_router(routes_produce.router)
router.include_router(routes_exports.router)
router.include_router(routes_packages.router)
router.include_router(routes_recordings.router)
router.include_router(routes_rules.router)
router.include_router(routes_lyrics.router)
router.include_router(routes_proposals.router)


# ── Modelle ────────────────────────────────────────────────────────────────────

@router.get("/models")
async def list_models(auth: Auth) -> list[dict]:
    return [m.to_dict() for m in await providers.list_models()]


# ── Songs ──────────────────────────────────────────────────────────────────────

@router.get("/projects/{project_id}/songs")
def list_songs(project_id: str, auth: Auth) -> list[dict]:
    guard(auth[0], project_id)
    return songs.list_songs(project_id)


@router.post("/projects/{project_id}/songs")
def create_song(project_id: str, body: SongBody, auth: Auth) -> dict:
    guard(auth[0], project_id)
    check_sources(project_id, body)
    try:
        return songs.create(project_id, body)
    except songs.SoundfontMissing as e:
        raise soundfont_missing(e) from e
    except ValidationError as e:
        raise invalid_song(e) from e


@router.get("/projects/{project_id}/songs/{song_id}")
def get_song(project_id: str, song_id: str, auth: Auth) -> dict:
    guard(auth[0], project_id)
    return song_or_404(project_id, song_id)


@router.put("/projects/{project_id}/songs/{song_id}")
def save_song(project_id: str, song_id: str, body: SongBody, auth: Auth) -> dict:
    guard(auth[0], project_id)
    check_sources(project_id, body)
    song_or_404(project_id, song_id)
    try:
        expected = int(body.get("expected_version") or 0)
    except (TypeError, ValueError, OverflowError) as e:
        raise invalid_request("expected_version muss eine Zahl sein") from e
    try:
        saved = songs.save(project_id, song_id, body, expected_version=expected)
    except songs.VersionConflict as e:
        raise version_conflict(e) from e
    except songs.SoundfontMissing as e:
        raise soundfont_missing(e) from e
    except ValidationError as e:
        raise invalid_song(e) from e
    if saved is None:
        raise song_not_found()
    return saved


@router.delete("/projects/{project_id}/songs/{song_id}")
def trash_song(project_id: str, song_id: str, auth: Auth) -> dict:
    guard(auth[0], project_id)
    if not songs.trash(project_id, song_id):
        raise song_not_found()
    return {"ok": True}


@router.get("/projects/{project_id}/trash")
def list_trash(project_id: str, auth: Auth) -> list[dict]:
    guard(auth[0], project_id)
    return songs.list_trash(project_id)


@router.post("/projects/{project_id}/trash/{song_id}/restore")
def restore_song(project_id: str, song_id: str, auth: Auth) -> dict:
    guard(auth[0], project_id)
    if not songs.restore(project_id, song_id):
        raise song_not_found()
    return {"ok": True}


# ── Bibliothek ─────────────────────────────────────────────────────────────────

@router.get("/projects/{project_id}/library")
async def list_library(project_id: str, auth: Auth) -> list[dict]:
    guard(auth[0], project_id)
    return await library.list_sources(project_id)


@router.post("/projects/{project_id}/library/upload")
async def upload(project_id: str, auth: Auth, file: UploadFile = File(...)) -> dict:
    guard(auth[0], project_id)
    data = await file.read(storage.MAX_UPLOAD_BYTES + 1)
    try:
        return await library.add_upload(project_id, file.filename or "", data, user=auth[0])
    except library.UploadError as e:
        raise coded(status.HTTP_400_BAD_REQUEST, "upload_rejected", message=str(e)) from e


class DeleteIn(BaseModel):
    source_rel: str = Field(min_length=1, max_length=500)


@router.post("/projects/{project_id}/library/delete")
def delete_clip(project_id: str, body: DeleteIn, auth: Auth) -> dict:
    guard(auth[0], project_id)
    if not library.delete_clip(project_id, body.source_rel):
        raise coded(status.HTTP_404_NOT_FOUND, "clip_not_found")
    return {"ok": True}


class LabelIn(BaseModel):
    source_rel: str = Field(min_length=1, max_length=500)
    name: str = Field(default="", max_length=300)


@router.post("/projects/{project_id}/library/label")
def set_label(project_id: str, body: LabelIn, auth: Auth) -> dict:
    """Eigener Anzeigename für eine Bibliotheks-Datei (leer = zurücksetzen). Die Datei selbst bleibt unverändert."""
    guard(auth[0], project_id)
    try:
        library.set_label(project_id, body.source_rel, body.name)
    except library.LabelError as e:
        raise coded(status.HTTP_400_BAD_REQUEST, "label_rejected", message=str(e)) from e
    return {"ok": True}


@router.get("/projects/{project_id}/file")
def get_file(
    project_id: str,
    who: Annotated[AuthPrincipal, Depends(require_principal_or_query)],
    rel: str = Query(min_length=1, max_length=500),
) -> FileResponse:
    """Audiodatei aus dem Projekt ausliefern (Player). Nur Audio-Endungen, nur innerhalb des Workspace.
    Nimmt auch ``?token=``, weil <audio> keinen Authorization-Header setzen kann."""
    guard(who.username, project_id)
    path = storage.safe_under(storage.workspace_root(project_id), rel)
    if path is None or not storage.audio_ext(path.name):
        raise coded(status.HTTP_404_NOT_FOUND, "file_not_found")
    try:
        # Aufnahmen gibt es nur unter ihrem eigenen Pfad, nie über einen Umweg: An ihm erkennt der Browser sie.
        file = (recordings.open_audio if storage.leads_to_recording(project_id, rel) else storage.open_inside)(project_id, rel)
    except FileNotFoundError as e:
        raise coded(status.HTTP_404_NOT_FOUND, "file_not_found") from e
    return OpenFileResponse(file, media_type=mimetypes.guess_type(path.name)[0] or "audio/mpeg")


# ── Erzeugen ───────────────────────────────────────────────────────────────────

class GenerateIn(BaseModel):
    model: str = Field(min_length=1, max_length=200)
    request: dict = Field(default_factory=dict)


@router.post("/projects/{project_id}/generate")
async def post_generate(project_id: str, body: GenerateIn, auth: Auth) -> dict:
    guard(auth[0], project_id)
    try:
        return await generate.generate_clip(project_id, body.model, body.request, user=auth[0])
    except ValidationError as e:
        raise coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_request", message=str(e)[:400]) from e
    except providers.UnknownModel as e:
        raise coded(status.HTTP_400_BAD_REQUEST, "unknown_model", model=str(e)) from e
    except providers.ProviderError as e:
        raise coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "generation_failed", message=str(e)) from e
