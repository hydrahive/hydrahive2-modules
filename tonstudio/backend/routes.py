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

from . import generate, library, providers, routes_produce, routes_scores, routes_sound, routes_versions, songs, storage
from .song_model import check_limits
from ._http import (
    Auth, SongBody, guard, invalid_request, invalid_song, song_not_found, song_or_404, soundfont_missing,
    version_conflict)

router = APIRouter()
router.include_router(routes_versions.router)
router.include_router(routes_sound.router)
router.include_router(routes_scores.router)
router.include_router(routes_produce.router)


def _dicts(value: object) -> list[dict]:
    """Nur die Objekte einer Liste. Falsche Formen meldet danach die Song-Prüfung (422)."""
    return [v for v in value if isinstance(v, dict)] if isinstance(value, list) else []


# Tiefer liegt keine Datei der Bibliothek. Jede Ebene kostet beim Auflösen Zeit, bei 8.192 Pads zählt das.
MAX_SOURCE_DEPTH = 32


def _check_sources(project_id: str, body: dict) -> None:
    """Jede Quelle eines Clips, Pads oder Loops muss im Projekt liegen (kein ``../``, kein absoluter Pfad), die eines Pads
    oder Loops auch eine Audio-Endung haben. Ob es die Datei gibt, zählt nicht: Sonst ließe sich ein Song nicht mehr speichern, sobald
    ein Clip gelöscht ist. Vorher zählen, sonst kosten Millionen erfundener Clips erst einmal Millionen Pfadprüfungen."""
    try:
        check_limits(body)
    except ValueError as e:
        raise coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_song", message=str(e)) from e
    root = storage.workspace_root(project_id)
    sources: dict[str, bool] = {}          # jede Quelle nur einmal prüfen, True = eines Pads oder Loops
    for t in _dicts(body.get("tracks")):
        for c in _dicts(t.get("clips")):
            sources.setdefault(str(c.get("source_rel") or ""), False)
        for field in ("pads", "slots"):        # die Plätze einer MIDI-Spur sind Texte, ``_dicts`` übergeht sie
            entries = t.get(field)
            for entry in _dicts(list(entries.values()) if isinstance(entries, dict) else None):
                sources[str(entry.get("source_rel") or "")] = True
    for rel, needs_audio in sources.items():
        if rel.count("/") >= MAX_SOURCE_DEPTH:
            raise coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_song",
                        message=f"Der Pfad einer Audiodatei hat zu viele Ordner (höchstens {MAX_SOURCE_DEPTH - 1})")
        path = storage.safe_under(root, rel)
        if path is None:
            raise coded(status.HTTP_400_BAD_REQUEST, "source_outside_project")
        if needs_audio and not storage.audio_ext(path.name):
            raise coded(status.HTTP_400_BAD_REQUEST, "source_not_audio")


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
    _check_sources(project_id, body)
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
    _check_sources(project_id, body)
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
    if path is None or not path.is_file() or not storage.audio_ext(path.name):
        raise coded(status.HTTP_404_NOT_FOUND, "file_not_found")
    return FileResponse(path, media_type=mimetypes.guess_type(path.name)[0] or "audio/mpeg")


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
