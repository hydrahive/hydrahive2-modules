"""REST der 3D-Werkstatt unter /api/modules/bild3d – die Seite im Menü (S0: Anlegen über die Seite, nicht nur per Agent).

Aufträge anlegen, lesen und abbrechen; zum Anlegen gibt es zwei Formen (wie beim Werkzeug `image_to_3d`, über dieselbe
`_create_job_core`): ein Bild per Pfad im Workspace (JSON) ODER ein Bild per Upload (multipart, Feld `file`).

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

from fastapi import APIRouter, Depends, Request, status
from fastapi.responses import FileResponse, Response
from starlette.datastructures import UploadFile as StarletteUpload

from hydrahive.api.middleware.auth import AuthPrincipal, require_principal_or_query
from hydrahive.api.middleware.errors import coded

from . import backends, clock, image_list, paths, store, thumbs, upload
from .errors import Bild3dError
from .images import inspect_bytes
from .tools import LIST_LIMIT, _STATE_TEXT, _create_job_core

router = APIRouter()
CAPABILITY = "module.bild3d"
MAX_INFO_BYTES = 64 * 1024
GLB_MEDIA_TYPE = "model/gltf-binary"
_BAD_INPUT_STATUS = {"bild3d_bad_input": status.HTTP_400_BAD_REQUEST, "bild3d_bad_image": status.HTTP_400_BAD_REQUEST,
                     "bild3d_bad_path": status.HTTP_400_BAD_REQUEST, "bild3d_no_backend": status.HTTP_503_SERVICE_UNAVAILABLE,
                     "bild3d_queue_full": status.HTTP_429_TOO_MANY_REQUESTS}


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
        out["model_file"] = Path(job["result_glb"]).name          # nur Dateiname (Zuordnung in der Oberfläche), kein Pfad
    return out


@router.get("/projects/{project_id}/jobs")
def list_jobs(project_id: str, who: Who) -> list[dict]:
    workspace = _workspace(who, project_id)
    return [_view(j, workspace) for j in store.list_owned(who.user_id, str(workspace), limit=LIST_LIMIT)]


def _raise_for(err: Bild3dError) -> None:
    """`Bild3dError` aus `_create_job_core` in den passenden HTTP-Status übersetzen."""
    raise coded(_BAD_INPUT_STATUS.get(err.code, status.HTTP_400_BAD_REQUEST), err.code, detail=err.detail) from None


_JOB_FIELDS = ("height_m", "max_triangles", "quality", "prompt")
_JOB_CASTERS = {"height_m": float, "max_triangles": int}


def _cast_form_value(name: str, raw: str) -> object:
    caster = _JOB_CASTERS.get(name)
    if caster is None or raw == "":
        return raw
    try:
        return caster(raw)
    except ValueError:
        raise Bild3dError("bild3d_bad_input", f"{name} muss eine Zahl sein") from None


async def _args_from_json(request: Request) -> dict:
    """Nur TATSÄCHLICH gesetzte Formfelder übernehmen (wie bei `_upload_from_form`): ein fehlendes Feld muss im
    Auftrag seinen eigenen Standardwert (z. B. `quality` → `fast`) behalten, nicht `None`."""
    try:
        body = await request.json()
    except ValueError:
        raise Bild3dError("bild3d_bad_input", "Der Body ist kein gültiges JSON") from None
    if not isinstance(body, dict):
        raise Bild3dError("bild3d_bad_input", "Der Body muss ein JSON-Objekt sein")
    args: dict = {"image": body.get("image")}
    for name in _JOB_FIELDS:
        if name in body and body[name] is not None:
            args[name] = body[name]
    return args


_MAX_MULTIPART_BODY = upload.MAX_UPLOAD_BYTES + 64 * 1024     # Bild plus Multipart-Rahmen und Formfelder


def _check_content_length(request: Request) -> None:
    """Vor dem Parsen ablehnen (sonst puffert Starlette die Datei schon, bevor unsere Prüfung greift)."""
    raw = request.headers.get("content-length")
    if raw is not None and raw.isdigit() and int(raw) > _MAX_MULTIPART_BODY:
        raise Bild3dError("bild3d_bad_image", f"größer als {upload.MAX_UPLOAD_BYTES // (1024 * 1024)} MB")


async def _upload_from_form(request: Request, workspace: Path) -> tuple[dict, Path | None]:
    """Multipart-Body einlesen: Feld `file` (Bild) plus die üblichen Formfelder."""
    _check_content_length(request)
    form = await request.form(max_files=1, max_fields=len(_JOB_FIELDS) + 1, max_part_size=upload.MAX_UPLOAD_BYTES)
    try:
        file = form.get("file")
        if not isinstance(file, StarletteUpload):
            raise Bild3dError("bild3d_bad_input", "Formfeld `file` (Bild) fehlt")
        saved_path, data = await upload.save_streaming(file, workspace)
        try:
            fmt, _mime, _w, _h = inspect_bytes(data)
        except Bild3dError:
            upload.remove_upload(saved_path)
            raise
        final_path = saved_path.with_name(upload.unique_name(file.filename, fmt))
        saved_path.rename(final_path)
        rel = paths.relative_to_workspace(workspace, final_path)
        args = {"image": rel}
        for name in _JOB_FIELDS:
            raw = form.get(name)
            if isinstance(raw, str) and raw != "":
                args[name] = _cast_form_value(name, raw)
        return args, final_path
    finally:
        await form.close()


@router.post("/projects/{project_id}/jobs")
async def create_job(project_id: str, who: Who, request: Request) -> dict:
    """Auftrag anlegen: multipart (Feld `file`, Bild-Upload) ODER JSON (`image` = Pfad im Workspace).

    Ohne eingerichtetes Backend wird gar nicht erst eine Datei angelegt (wie bei `image_to_3d`, P6-Verhalten).
    """
    workspace = _workspace(who, project_id)
    if backends.current() is None:
        raise coded(status.HTTP_503_SERVICE_UNAVAILABLE, "bild3d_no_backend")
    content_type = request.headers.get("content-type", "")
    saved_path: Path | None = None
    try:
        if content_type.startswith("multipart/form-data"):
            args, saved_path = await _upload_from_form(request, workspace)
        else:
            args = await _args_from_json(request)
        return _create_job_core(user_id=who.user_id, username=who.username, workspace=workspace, args=args)
    except Bild3dError as err:
        upload.remove_upload(saved_path)
        _raise_for(err)


@router.get("/projects/{project_id}/images")
def list_images(project_id: str, who: Who) -> list[dict]:
    """Bilddateien im Workspace (Auswahl-Hilfe fürs Anlegen per Pfad), neueste zuerst."""
    workspace = _workspace(who, project_id)
    return image_list.list_images(workspace)


@router.get("/projects/{project_id}/images/thumb")
def image_thumb(project_id: str, path: str, who: Who, request: Request) -> Response:
    """Kleine JPEG-Vorschau eines Bilds im Workspace (Bildauswahl der Seite). Pfadprüfung wie überall
    (`paths.resolve_inside`), Ausgabe immer neu kodiert, nie die Originaldatei."""
    workspace = _workspace(who, project_id)
    try:
        data, etag = thumbs.thumbnail(workspace, path)
    except Bild3dError as err:
        raise coded(status.HTTP_400_BAD_REQUEST, err.code, detail=err.detail) from None
    headers = {"ETag": etag, "Cache-Control": "private, max-age=3600"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return Response(content=data, media_type="image/jpeg", headers=headers)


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
