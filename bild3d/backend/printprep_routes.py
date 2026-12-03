"""REST für "Für den Druck vorbereiten" (S1 Teil 2), unter /api/modules/bild3d – gleiche Zugriffsschichten wie
`routes.py` (`_who`/`_workspace` von dort wiederverwendet: `module.bild3d`, Projekt-Mitgliedschaft).

Anlegen (POST) ist hier erlaubt (anders als bei `routes.py`/Bild→3D, das nur Agenten starten): Blender braucht
Minuten, aber das Anlegen selbst ist sofort fertig (`printprep_store.create`), gerechnet wird im Hintergrund-Job.

Download nur für fertige, eigene Aufträge; Pfad kommt aus dem Modell-Namen (nicht aus Nutzereingabe) und geht
durch `paths.resolve_inside` (kein `..`, kein Symlink, normale Datei im Workspace).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, status
from fastapi.responses import FileResponse

from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded

from . import clock, paths, printprep_store as pstore
from .errors import Bild3dError
from .printprep import DEFAULT_VOXEL_MM
from .printprep_tools import (
    BASE_MM_RANGE, HEIGHT_MM_RANGE, HOLLOW_MM_RANGE, LIST_LIMIT, VOXEL_MM_RANGE, _describe_printprep,
    _number_in_range,
)
from .routes import Who, _workspace

router = APIRouter()
KIND_SUFFIX = {"stl": ".stl", "3mf": ".3mf", "json": ".print.json"}
KIND_MEDIA = {"stl": "model/stl", "3mf": "model/3mf", "json": "application/json"}


def _validate_create_body(body: dict) -> tuple[str, dict]:
    model = body.get("model")
    if not isinstance(model, str) or not model.strip():
        raise Bild3dError("bild3d_bad_input", "model (Pfad zum GLB im Workspace) fehlt")
    if body.get("height_mm") is None:
        raise Bild3dError("bild3d_bad_input", "height_mm fehlt")
    params = {
        "height_mm": _number_in_range(body.get("height_mm"), "height_mm", *HEIGHT_MM_RANGE, HEIGHT_MM_RANGE[0]),
        "voxel_mm": _number_in_range(body.get("voxel_mm"), "voxel_mm", *VOXEL_MM_RANGE, DEFAULT_VOXEL_MM),
        "base_mm": _number_in_range(body.get("base_mm"), "base_mm", *BASE_MM_RANGE, 0.0),
        "hollow_mm": _number_in_range(body.get("hollow_mm"), "hollow_mm", *HOLLOW_MM_RANGE, 0.0),
    }
    return model.strip(), params


@router.post("/projects/{project_id}/printprep")
def create_printprep(project_id: str, body: dict, who: Who) -> dict:
    workspace = _workspace(who, project_id)
    try:
        model, params = _validate_create_body(body)
        paths.resolve_inside(workspace, model)             # nur prüfen: existiert, kein `..`, kein Symlink
    except Bild3dError as err:
        raise coded(status.HTTP_400_BAD_REQUEST, err.code, detail=err.detail) from None
    job_id = pstore.create(user_id=who.user_id, username=who.username, workspace=str(workspace), model=model,
                           params_json=json.dumps(params))
    return {"job_id": job_id, "state": "queued"}


@router.get("/projects/{project_id}/printprep")
def list_printprep(project_id: str, who: Who) -> list[dict]:
    workspace = _workspace(who, project_id)
    jobs = pstore.list_owned(who.user_id, str(workspace), limit=LIST_LIMIT)
    return [_describe_printprep(j) for j in jobs]


def _owned_or_404(who: AuthPrincipal, workspace: Path, job_id: str) -> dict:
    job = pstore.get_owned(who.user_id, str(workspace), job_id)
    if job is None:
        raise coded(status.HTTP_404_NOT_FOUND, "bild3d_job_not_found")
    return job


@router.get("/projects/{project_id}/printprep/{job_id}/file/{kind}")
def get_printprep_file(project_id: str, job_id: str, kind: str, who: Who) -> FileResponse:
    if kind not in KIND_SUFFIX:
        raise coded(status.HTTP_400_BAD_REQUEST, "bild3d_bad_input", detail="kind muss stl, 3mf oder json sein")
    workspace = _workspace(who, project_id)
    job = _owned_or_404(who, workspace, job_id)
    if job["state"] != "done":
        raise coded(status.HTTP_404_NOT_FOUND, "bild3d_job_not_found")
    name = Path(job["model"]).stem
    rel = f"print/{name}{KIND_SUFFIX[kind]}"
    try:
        path = paths.resolve_inside(workspace, rel)
    except Bild3dError as err:
        raise coded(status.HTTP_400_BAD_REQUEST, err.code) from None
    filename = (job["model"].rsplit("/", 1)[-1].rsplit(".", 1)[0] or "modell")[:80] + KIND_SUFFIX[kind]
    return FileResponse(path, media_type=KIND_MEDIA[kind], filename=filename)


@router.post("/projects/{project_id}/printprep/{job_id}/cancel")
def cancel_printprep(project_id: str, job_id: str, who: Who) -> dict:
    workspace = _workspace(who, project_id)
    _owned_or_404(who, workspace, job_id)
    if not pstore.cas(job_id, pstore.ACTIVE, state="cancelled", finished_at=clock.now()):
        raise coded(status.HTTP_409_CONFLICT, "bild3d_cannot_cancel")
    return {"ok": True}
