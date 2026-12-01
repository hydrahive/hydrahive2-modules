"""REST der 3D-Werkstatt unter /api/modules/bild3d – die Seite im Menü (E3, kleine Version).

Nur lesen und abbrechen, kein Anlegen: Aufträge startet ein Agent mit `image_to_3d`.

Zugriff in drei Schichten:
1. Der Kern hängt den Router mit der Freigabe `module.bild3d` (admin_only) ein (`mount_module_routers`); eine zweite,
   gleiche Prüfung steht hier (`_who`), falls der Router je anders eingehängt wird.
2. Das Projekt muss dem Nutzer gehören (Mitglied) – sonst 404, wie bei jedem unbekannten Projekt.
3. Aufträge sind an Nutzer UND Workspace gebunden (`store.get_owned`): fremde Aufträge sind nicht zu unterscheiden von
   unbekannten.

Das Modell wird nur ausgeliefert, wenn der Auftrag `done` ist und `result_glb` mit der EIGENEN Pfadprüfung des Moduls
(`paths.resolve_inside`: kein `..`, kein Symlink, normale Datei im Workspace) aufgelöst werden kann.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, status
from fastapi.responses import FileResponse

from hydrahive.api.middleware.auth import AuthPrincipal, require_principal_or_query
from hydrahive.api.middleware.errors import coded

from . import clock, paths, store
from .errors import Bild3dError
from .tools import LIST_LIMIT, _STATE_TEXT

router = APIRouter()
CAPABILITY = "module.bild3d"
MAX_INFO_BYTES = 64 * 1024
GLB_MEDIA_TYPE = "model/gltf-binary"


def _who(principal: Annotated[AuthPrincipal, Depends(require_principal_or_query)]) -> AuthPrincipal:
    from hydrahive.access import check

    if check.level(user_id=principal.user_id, role=principal.role, capability=CAPABILITY) is None:
        raise coded(status.HTTP_403_FORBIDDEN, "capability_denied", capability=CAPABILITY)
    return principal


Who = Annotated[AuthPrincipal, Depends(_who)]


def _workspace(who: AuthPrincipal, project_id: str) -> Path:
    """Workspace des Projekts, nur für Mitglieder; sonst 404 (auch bei ungültiger Kennung)."""
    from hydrahive.projects._config_io import list_for_user
    from hydrahive.projects._paths import ensure_workspace

    if not any(p.get("id") == project_id for p in list_for_user(who.username)):
        raise coded(status.HTTP_404_NOT_FOUND, "project_not_found")
    return ensure_workspace(project_id).resolve()


def _info(workspace: Path, rel: str | None) -> dict:
    """Kleine Angaben (Dreiecke, Größe) aus der Ergebnis-JSON; jeder Fehler heißt „keine Angaben“."""
    if not rel:
        return {}
    try:
        path = paths.resolve_inside(workspace, rel)
        if path.stat().st_size > MAX_INFO_BYTES:
            return {}
        data = json.loads(path.read_text(encoding="utf-8"))
    except (Bild3dError, OSError, ValueError):
        return {}
    keys = ("triangles_in", "triangles_out", "bytes_in", "bytes_out", "textured", "duration_s", "height_m")
    return {k: data[k] for k in keys if isinstance(data, dict) and k in data}


def _view(job: dict, workspace: Path) -> dict:
    out = {
        "id": job["id"], "state": job["state"], "state_text": _STATE_TEXT.get(job["state"], job["state"]),
        "progress": round(float(job["progress"] or 0.0), 2), "image": job["image"], "name": job["name"],
        "created_at": job["created_at"], "finished_at": job["finished_at"],
        "has_model": job["state"] == "done" and bool(job["result_glb"]),
        "active": job["state"] in store.ACTIVE,
    }
    if job["state"] == "failed":
        out["error"] = {"code": job["error_code"] or "", "text": job["error_text"] or ""}
    if out["has_model"]:
        out["info"] = _info(workspace, job["result_json"])
    return out


@router.get("/projects/{project_id}/jobs")
def list_jobs(project_id: str, who: Who) -> list[dict]:
    workspace = _workspace(who, project_id)
    return [_view(j, workspace) for j in store.list_owned(who.user_id, str(workspace), limit=LIST_LIMIT)]


def _owned_or_404(who: AuthPrincipal, workspace: Path, job_id: str) -> dict:
    job = store.get_owned(who.user_id, str(workspace), job_id)
    if job is None:
        raise coded(status.HTTP_404_NOT_FOUND, "bild3d_job_not_found")
    return job


@router.get("/projects/{project_id}/jobs/{job_id}/glb")
def get_glb(project_id: str, job_id: str, who: Who) -> FileResponse:
    workspace = _workspace(who, project_id)
    job = _owned_or_404(who, workspace, job_id)
    if job["state"] != "done" or not job["result_glb"]:
        raise coded(status.HTTP_404_NOT_FOUND, "bild3d_job_not_found")
    try:
        path = paths.resolve_inside(workspace, job["result_glb"])
    except Bild3dError as err:
        raise coded(status.HTTP_400_BAD_REQUEST, err.code) from None
    filename = (job["name"] or "modell").replace("/", "_").replace("\\", "_")[:80] + ".glb"
    return FileResponse(path, media_type=GLB_MEDIA_TYPE, filename=filename)


@router.post("/projects/{project_id}/jobs/{job_id}/cancel")
def cancel_job(project_id: str, job_id: str, who: Who) -> dict:
    workspace = _workspace(who, project_id)
    _owned_or_404(who, workspace, job_id)
    if not store.cas(job_id, store.ACTIVE, state="cancelled", finished_at=clock.now()):
        raise coded(status.HTTP_409_CONFLICT, "bild3d_cannot_cancel")
    return {"ok": True}
