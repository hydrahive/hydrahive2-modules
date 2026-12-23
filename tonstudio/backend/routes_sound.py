"""Klangbänke für den Klangmotor im Browser (SPEC-STUDIO.md §7): die mitgelieferte und eigene je Projekt.

Der Browser hängt beim Laden die SHA-256 als ``?v=`` an, deshalb darf er die Antwort dauerhaft behalten.
"""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from hydrahive.api.middleware.errors import coded

from . import soundfont_presets, soundfont_use, soundfonts
from ._http import Auth, guard
from .uploads import UploadRejected, read_upload

router = APIRouter()
BUILTIN = Path(__file__).resolve().parent / "assets" / "FluidR3Mono_GM.sf3"
BASE = "/projects/{project_id}/soundfonts"


def _not_found():
    return coded(status.HTTP_404_NOT_FOUND, "soundfont_not_found")


def _file(path: Path) -> FileResponse:
    return FileResponse(path, media_type="application/octet-stream",
                        headers={"Cache-Control": "private, max-age=31536000, immutable"})


@router.get("/soundfonts/{soundfont_id}")
def get_builtin(soundfont_id: str, auth: Auth) -> FileResponse:
    if soundfont_id != "builtin" or not BUILTIN.is_file():
        raise _not_found()
    return _file(BUILTIN)


@router.get("/soundfonts/{soundfont_id}/presets")
def builtin_presets(soundfont_id: str, auth: Auth) -> list[dict]:
    if soundfont_id != "builtin" or not BUILTIN.is_file():
        raise _not_found()
    return soundfont_presets.presets(BUILTIN)


@router.get(BASE)
def list_soundfonts(project_id: str, auth: Auth) -> list[dict]:
    guard(auth[0], project_id)
    return soundfonts.listing(project_id)


@router.post(BASE)
async def upload_soundfont(project_id: str, request: Request, auth: Auth) -> dict:
    """Formular mit dem Feld ``file``. Die Anmeldung wird geprüft, bevor etwas gelesen wird."""
    guard(auth[0], project_id)
    try:
        async with read_upload(request, soundfonts.MAX_BYTES) as file:
            return await run_in_threadpool(soundfonts.add, project_id, file.filename or "", file.file, user=auth[0])
    except UploadRejected as e:
        raise coded(e.status, "soundfont_rejected", message=str(e)) from e


@router.get(BASE + "/{soundfont_id}")
def get_soundfont(project_id: str, soundfont_id: str, auth: Auth) -> FileResponse:
    guard(auth[0], project_id)
    path = soundfonts.find(project_id, soundfont_id)
    if path is None:
        raise _not_found()
    return _file(path)


@router.get(BASE + "/{soundfont_id}/presets")
def own_presets(project_id: str, soundfont_id: str, auth: Auth) -> list[dict]:
    """Klänge einer eigenen Klangbank. Die Namen sind Fremdtext."""
    guard(auth[0], project_id)
    path = soundfonts.find(project_id, soundfont_id)
    if path is None:
        raise _not_found()
    return soundfont_presets.presets(path)


@router.delete(BASE + "/{soundfont_id}")
def delete_soundfont(project_id: str, soundfont_id: str, auth: Auth) -> dict:
    guard(auth[0], project_id)
    try:
        found = soundfont_use.delete(project_id, soundfont_id)
    except soundfont_use.SoundfontInUse as e:
        raise coded(status.HTTP_409_CONFLICT, "soundfont_in_use", titles=e.titles) from e
    if not found:
        raise _not_found()
    return {"ok": True}
