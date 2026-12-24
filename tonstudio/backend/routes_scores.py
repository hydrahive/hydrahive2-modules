"""Originale importierter MIDI-Dateien: ablegen, auflisten, herunterladen. Ändern und Löschen gibt es nicht."""
from __future__ import annotations

from fastapi import APIRouter, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from hydrahive.api.middleware.errors import coded

from . import scores
from ._http import Auth, OpenFileResponse, guard
from .uploads import UploadRejected, read_upload

router = APIRouter()
BASE = "/projects/{project_id}/scores"


@router.get(BASE)
def list_scores(project_id: str, auth: Auth) -> list[dict]:
    guard(auth[0], project_id)
    return scores.listing(project_id)


@router.post(BASE)
async def upload_score(project_id: str, request: Request, auth: Auth) -> dict:
    """Formular mit dem Feld ``file``. Die Anmeldung wird geprüft, bevor etwas gelesen wird."""
    guard(auth[0], project_id)
    try:
        async with read_upload(request, scores.MAX_BYTES) as file:
            return await run_in_threadpool(scores.add, project_id, file.filename or "", file.file, user=auth[0])
    except UploadRejected as e:
        raise coded(e.status, "score_rejected", message=str(e)) from e


@router.get(BASE + "/{score_id}")
def get_score(project_id: str, score_id: str, auth: Auth) -> FileResponse:
    guard(auth[0], project_id)
    found = scores.open_file(project_id, score_id)
    if found is None:
        raise coded(status.HTTP_404_NOT_FOUND, "score_not_found")
    return OpenFileResponse(found[0], media_type="audio/midi", filename=found[1])
