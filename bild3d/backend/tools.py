"""Agentenwerkzeuge der 3D-Werkstatt: `image_to_3d` (Auftrag anlegen), `image_to_3d_status` (Stand, Liste, Abbruch) und
`web3d_vendor` (three.js als Dateien in den Workspace legen, kein Download nötig).

Beide Werkzeuge kehren sofort zurück: `image_to_3d` prüft nur Eingaben, Pfad und Bild und legt den Auftrag an; gerechnet wird
im periodischen Job (`engine.tick`). Es gibt hier keinen Netzaufruf – ohne eingerichtetes Backend scheitert `image_to_3d`
sofort mit `bild3d_no_backend`.

Sichtbarkeit und Rechte regelt der Kern, nicht dieses Modul: Der Bereich `mesh_workshop` (Schalter im Agenten-Editor) bestimmt,
ob der Agent die Werkzeuge bekommt; die Capability `bild3d.agents` (`admin_only`) wird im Dispatcher geprüft. Zusätzlich prüft
`_require_allowed` hier noch einmal (zweite Schranke, falls ein Werkzeug auf einem anderen Weg aufgerufen wird).

Aufträge gehören einem Nutzer (feste ID) UND einem Workspace; fremde Aufträge sind weder sichtbar noch abbrechbar – die
Antwort ist dieselbe wie bei einer unbekannten ID.
"""
from __future__ import annotations

import asyncio
import json
import math
from pathlib import Path

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from . import backends, clock, engine, images, post, store, web3d
from .errors import Bild3dError

MIN_TRIANGLES, MAX_TRIANGLES, DEFAULT_TRIANGLES = 1000, 100_000, 20_000
DEFAULT_HEIGHT_M, MAX_HEIGHT_M = 1.0, 100.0
MAX_VIEWS = 3
MAX_PROMPT_CHARS = 2000
MAX_ACTIVE_PER_USER = 5
LIST_LIMIT = 20
QUALITIES = ("fast", "good")
CAPABILITY = "bild3d.agents"

_STATE_TEXT = {
    "queued": "wartet",
    "running": "wird berechnet",
    "post": "wird abgelegt",
    "done": "fertig",
    "failed": "fehlgeschlagen",
    "cancelled": "abgebrochen",
}


def _fail(err: Bild3dError) -> ToolResult:
    return ToolResult.fail(f"{err.code}: {err.text()}", code=err.code)


def _require_allowed(ctx: ToolContext) -> str:
    """Stabile Nutzer-ID des Laufs. Unbekannter Nutzer oder fehlende Freigabe: `Bild3dError`."""
    from hydrahive.access import check

    user_id = check.user_id_for(ctx.user_id)
    if not user_id:
        raise Bild3dError("bild3d_user_unknown")
    if not check.can_use_as(ctx.user_id, CAPABILITY):
        raise Bild3dError("bild3d_forbidden")
    return user_id


def _workspace(ctx: ToolContext) -> Path:
    return Path(ctx.workspace).resolve()


def _int_in_range(value: object, name: str, low: int, high: int, default: int) -> int:
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, (int, float)) or int(value) != value:
        raise Bild3dError("bild3d_bad_input", f"{name} muss eine ganze Zahl sein")
    number = int(value)
    if not low <= number <= high:
        raise Bild3dError("bild3d_bad_input", f"{name} muss zwischen {low} und {high} liegen")
    return number


def _height(value: object) -> float:
    if value is None:
        return DEFAULT_HEIGHT_M
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise Bild3dError("bild3d_bad_input", "height_m muss eine Zahl sein")
    number = float(value)
    if not math.isfinite(number) or not 0 < number <= MAX_HEIGHT_M:
        raise Bild3dError("bild3d_bad_input", f"height_m muss größer 0 und höchstens {MAX_HEIGHT_M:g} sein")
    return number


def _text(value: object, name: str, limit: int) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise Bild3dError("bild3d_bad_input", f"{name} muss ein Text sein")
    if len(value) > limit:
        raise Bild3dError("bild3d_bad_input", f"{name} ist länger als {limit} Zeichen")
    return value.strip()


def _view_paths(value: object) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise Bild3dError("bild3d_bad_input", "views muss eine Liste von Pfaden sein")
    if len(value) > MAX_VIEWS:
        raise Bild3dError("bild3d_bad_input", f"views darf höchstens {MAX_VIEWS} Pfade enthalten")
    return value


def _check_images(workspace: Path, image: object, views: list[str]) -> tuple[images.ImageData, list[images.ImageData]]:
    if not isinstance(image, str) or not image.strip():
        raise Bild3dError("bild3d_bad_input", "image (Pfad zum Bild im Workspace) fehlt")
    main = images.load_image(workspace, image)
    return main, [images.load_image(workspace, v) for v in views]


def _create_job_core(*, user_id: str, username: str, workspace: Path, args: dict) -> dict:
    """Prüfen und Auftrag anlegen – von `image_to_3d` (Werkzeug) UND der Route `POST .../jobs` genutzt.

    Reihenfolge bewusst so: Backend zuerst (kein Dateizugriff ohne eingerichtetes Backend, siehe P6-Tests), dann die
    einfachen Eingaben, zuletzt Bild (Dateizugriff) und Warteschlange.
    """
    backend = backends.current()
    if backend is None:                                    # zuerst: ohne Backend gibt es nichts weiter zu prüfen
        raise Bild3dError("bild3d_no_backend")
    max_triangles = _int_in_range(args.get("max_triangles"), "max_triangles", MIN_TRIANGLES, MAX_TRIANGLES,
                                  DEFAULT_TRIANGLES)
    height_m = _height(args.get("height_m"))
    quality = args.get("quality", "fast")
    if quality not in QUALITIES:
        raise Bild3dError("bild3d_bad_input", "quality muss `fast` oder `good` sein")
    prompt = _text(args.get("prompt"), "prompt", MAX_PROMPT_CHARS)
    main, extra = _check_images(workspace, args.get("image"), _view_paths(args.get("views")))
    if store.count_active_for(user_id) >= MAX_ACTIVE_PER_USER:
        raise Bild3dError("bild3d_queue_full")
    job_id = store.create(
        user_id=user_id, username=username, workspace=str(workspace), backend=backend.name, image=main.rel,
        views_json=json.dumps([v.rel for v in extra]), prompt=prompt, max_triangles=max_triangles, height_m=height_m,
        quality=quality, name=post.safe_name(main.rel), timeout_s=engine.DEFAULT_TIMEOUT_S)
    return {
        "job_id": job_id, "state": "queued", "state_text": _STATE_TEXT["queued"],
        "note": ("Der Auftrag läuft im Hintergrund und kann einige Minuten dauern. Mit `image_to_3d_status` und dieser "
                 "job_id siehst du den Stand; das Ergebnis liegt danach unter `models/` im Workspace."),
    }


def _create_job(args: dict, ctx: ToolContext) -> dict:
    user_id = _require_allowed(ctx)
    return _create_job_core(user_id=user_id, username=ctx.user_id, workspace=_workspace(ctx), args=args)


async def _image_to_3d(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        # Dateien lesen und prüfen darf den Ereignis-Kreislauf nicht blockieren.
        return ToolResult.ok(await asyncio.to_thread(_create_job, args or {}, ctx))
    except Bild3dError as err:
        return _fail(err)


def _describe(job: dict, *, brief: bool = False) -> dict:
    out: dict = {
        "job_id": job["id"], "state": job["state"], "state_text": _STATE_TEXT.get(job["state"], job["state"]),
        "progress": round(float(job["progress"] or 0.0), 2), "image": job["image"], "created_at": job["created_at"],
    }
    if job["state"] == "failed":
        out["error"] = {"code": job["error_code"] or "", "text": job["error_text"] or ""}
    if job["state"] == "done":
        out["result"] = {"glb": job["result_glb"], "json": job["result_json"]}
    if not brief:
        out.update({
            "views": json.loads(job["views"] or "[]"), "prompt": job["prompt"], "max_triangles": job["max_triangles"],
            "height_m": job["height_m"], "quality": job["quality"], "started_at": job["started_at"],
            "finished_at": job["finished_at"],
        })
    return out


def _status(args: dict, ctx: ToolContext) -> dict:
    user_id = _require_allowed(ctx)
    workspace = str(_workspace(ctx))
    action = args.get("action") or "status"
    if action not in ("status", "cancel"):
        raise Bild3dError("bild3d_bad_input", "action muss `status` oder `cancel` sein")
    job_id = args.get("job_id")
    if job_id is not None and not isinstance(job_id, str):
        raise Bild3dError("bild3d_bad_input", "job_id muss ein Text sein")
    job_id = (job_id or "").strip()
    if action == "cancel" and not job_id:
        raise Bild3dError("bild3d_bad_input", "Zum Abbrechen wird die job_id gebraucht")
    if not job_id:
        jobs = store.list_owned(user_id, workspace, limit=LIST_LIMIT)
        return {"jobs": [_describe(j, brief=True) for j in jobs], "count": len(jobs)}
    job = store.get_owned(user_id, workspace, job_id)
    if job is None:
        raise Bild3dError("bild3d_job_not_found")
    if action == "cancel":
        if not store.cas(job_id, store.ACTIVE, state="cancelled", finished_at=clock.now()):
            raise Bild3dError("bild3d_cannot_cancel")
        job = store.get_owned(user_id, workspace, job_id) or job
        return {**_describe(job), "note": "Der Auftrag wurde abgebrochen."}
    return _describe(job)


async def _image_to_3d_status(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        return ToolResult.ok(await asyncio.to_thread(_status, args or {}, ctx))
    except Bild3dError as err:
        return _fail(err)


IMAGE_TO_3D = Tool(
    name="image_to_3d",
    description=(
        "Wandelt ein Bild aus dem Workspace in ein 3D-Modell (.glb) um. Der Auftrag läuft lokal auf dem GPU-Rechner im "
        "Hintergrund; das Werkzeug antwortet sofort mit einer job_id. Den Stand liest du mit `image_to_3d_status`; das "
        "Ergebnis liegt danach unter `models/` im Workspace. Erlaubt sind PNG, JPEG und WebP bis 20 MB und 8192 Pixel je "
        "Seite, nur normale Dateien im eigenen Workspace (keine Symlinks, kein `..`). Ein Objekt mit freigestelltem "
        "Hintergrund gibt die besten Ergebnisse."),
    schema={
        "type": "object",
        "properties": {
            "image": {"type": "string", "description": "Pfad zum Bild, relativ zum Workspace."},
            "prompt": {"type": "string", "description": "Optional: kurze Beschreibung des Objekts."},
            "views": {"type": "array", "items": {"type": "string"}, "maxItems": MAX_VIEWS,
                      "description": "Optional: weitere Ansichten (hinten, links, rechts) als Pfade im Workspace."},
            "max_triangles": {"type": "integer", "minimum": MIN_TRIANGLES, "maximum": MAX_TRIANGLES,
                              "default": DEFAULT_TRIANGLES, "description": "Ziel für die Zahl der Dreiecke."},
            "height_m": {"type": "number", "exclusiveMinimum": 0, "maximum": MAX_HEIGHT_M, "default": DEFAULT_HEIGHT_M,
                         "description": "Höhe des Modells in Metern."},
            "quality": {"type": "string", "enum": list(QUALITIES), "default": "fast",
                        "description": "`fast` ist schneller, `good` sorgfältiger."},
        },
        "required": ["image"],
    },
    execute=_image_to_3d,
    category="3d",
)

IMAGE_TO_3D_STATUS = Tool(
    name="image_to_3d_status",
    description=(
        "Zeigt den Stand eines 3D-Auftrags (Zustand, Fortschritt, Fehler, Ergebnis-Pfade). Ohne job_id: Liste deiner "
        "letzten Aufträge in diesem Workspace. Mit action=cancel und job_id: bricht einen wartenden oder laufenden "
        "Auftrag ab. Du siehst nur Aufträge aus deinem eigenen Workspace."),
    schema={
        "type": "object",
        "properties": {
            "job_id": {"type": "string", "description": "Auftrags-ID aus `image_to_3d`. Leer = Liste."},
            "action": {"type": "string", "enum": ["status", "cancel"], "default": "status",
                       "description": "`cancel` bricht den Auftrag ab (job_id nötig)."},
        },
        "required": [],
    },
    execute=_image_to_3d_status,
    category="3d",
)

_LOAD_HINT = (
    "So lädst du es: Lege die Seite in den Ordner `{target}/` und füge den Inhalt von `{html}` in ihr `<head>` ein (importmap). "
    "Dann: `import * as THREE from 'three'; import {{ GLTFLoader }} from 'three/addons/loaders/GLTFLoader.js'; "
    "import {{ MeshoptDecoder }} from 'three/addons/libs/meshopt_decoder.module.js';` und "
    "`const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);` – ohne den Meshopt-Decoder lädt kein "
    "Modell aus `image_to_3d`, weil diese GLBs `EXT_meshopt_compression` nutzen. Die Seite muss über einen Webserver "
    "geöffnet werden (nicht per file://). three.js {version}; alles liegt lokal, es wird nichts aus dem Netz geladen."
)


def _vendor(args: dict, ctx: ToolContext) -> dict:
    _require_allowed(ctx)
    target = args.get("target")
    if not isinstance(target, str) or not target.strip():
        raise Bild3dError("bild3d_bad_input", "target (Ordner im Workspace, z. B. `diorama`) fehlt")
    done = web3d.vendor_into(_workspace(ctx), target)
    return {
        "dir": done["dir"], "version": done["version"], "count": done["count"], "total_bytes": done["total_bytes"],
        "files": [{"path": f["path"], "size": f["size"]} for f in done["files"]],
        "importmap_json": done["importmap_json"], "importmap_html": done["importmap_html"], "importmap": done["importmap"],
        "howto": _LOAD_HINT.format(target=done["target"], html=done["importmap_html"], version=done["version"]),
    }


async def _web3d_vendor(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        return ToolResult.ok(await asyncio.to_thread(_vendor, args or {}, ctx))
    except Bild3dError as err:
        return _fail(err)


WEB3D_VENDOR = Tool(
    name="web3d_vendor",
    description=(
        "Kopiert three.js (feste, mitgelieferte Version samt GLTFLoader, Meshopt-, Draco- und KTX2-Decoder) nach "
        "`<target>/vendor/three/` im Workspace und legt eine importmap-Vorlage dazu. Danach braucht eine Webseite keinen "
        "Download und kein Netz. `target` ist ein Ordner im eigenen Workspace (z. B. `diorama`); fehlende Ordner werden "
        "angelegt, Symlinks und `..` werden abgelehnt. Die Antwort enthält die Dateiliste und eine kurze Anleitung zum Laden."),
    schema={
        "type": "object",
        "properties": {
            "target": {"type": "string", "description": "Ordner relativ zum Workspace, in dem die Seite liegt, z. B. `diorama`."},
        },
        "required": ["target"],
    },
    execute=_web3d_vendor,
    category="3d",
)

ALL_TOOLS = (IMAGE_TO_3D, IMAGE_TO_3D_STATUS, WEB3D_VENDOR)
