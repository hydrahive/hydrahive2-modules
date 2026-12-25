"""Produzieren: Vorlage ablegen, Auftrag starten, Stand abfragen (SPEC-STUDIO.md §6.7)."""
from __future__ import annotations

from fastapi import APIRouter, Request, status
from pydantic import BaseModel, Field

from hydrahive.api.middleware.errors import coded

from . import produce, produce_edit, storage
from ._http import Auth, guard
from .lyrics import MAX_VERSION
from .uploads import UploadRejected, read_upload

router = APIRouter()
BASE = "/projects/{project_id}/produce"


@router.post(BASE + "/template")
async def upload_template(project_id: str, request: Request, auth: Auth) -> dict:
    """Formular mit dem Feld ``file`` (WAV). Kostet nichts, erst der Auftrag geht an den Anbieter."""
    guard(auth[0], project_id)
    try:
        async with read_upload(request, storage.MAX_UPLOAD_BYTES) as file:
            return await produce.add_template(project_id, file.filename or "", file.file, user=auth[0])
    except UploadRejected as e:
        raise coded(e.status, "upload_rejected", message=str(e)) from e


class OrderIn(BaseModel):
    job_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    model: str = Field(min_length=1, max_length=200)
    prompt: str = Field(min_length=1, max_length=12_000)
    template_rel: str = Field(min_length=1, max_length=500)
    song_id: str = Field(pattern=r"^[a-f0-9]{32}$")
    name: str = Field(default="", max_length=120)
    from_s: float = Field(default=0.0, ge=0, allow_inf_nan=False)
    # Welche Version des Liedtexts gesungen wird (lyrics.py), ``None``: keine gespeicherte
    lyrics_version: int | None = Field(default=None, ge=1, le=MAX_VERSION, strict=True)
    # So viel lauter als die Skizze im Song ist die Vorlage. Der Browser braucht es beim Vergleichen, ältere Aufträge haben es nicht.
    template_gain_db: float | None = Field(default=None, ge=-200, le=200, allow_inf_nan=False)
    # Singt darin jemand? ``None``: nicht bekannt. Solche Fassungen lassen sich nicht nachbearbeiten.
    vocals: bool | None = Field(default=None, strict=True)
    # Nachbearbeiten: Statt der Vorlage geht diese Fassung hinaus.
    edit: produce_edit.EditIn | None = None


@router.post(BASE)
async def order(project_id: str, body: OrderIn, auth: Auth) -> dict:
    guard(auth[0], project_id)
    data = body.model_dump()
    if body.edit:
        try:
            template, data = await produce_edit.prepare(project_id, data)
        except produce_edit.EditRejected as e:
            raise coded(404 if e.code == "clip_not_found" else 422, e.code) from e
    else:
        template = produce.template_path(project_id, body.template_rel)
    if template is None:
        raise coded(status.HTTP_404_NOT_FOUND, "clip_not_found")
    try:
        return await produce.start(project_id, data, template, user=auth[0])
    except produce.Busy as e:
        raise coded(status.HTTP_409_CONFLICT, "produce_busy") from e


@router.get(BASE)
def list_orders(project_id: str, auth: Auth) -> list[dict]:
    guard(auth[0], project_id)
    return produce.listing(project_id)
