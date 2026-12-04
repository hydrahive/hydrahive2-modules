"""Agentenwerkzeuge der 3D-Werkstatt: `image_to_3d` (Auftrag anlegen), `image_to_3d_status` (Stand, Liste, Abbruch),
`web3d_vendor` (three.js als Dateien in den Workspace legen, kein Download nötig) und `print_colors` (S2a Teil 2:
texturiertes GLB → Druckfarben-3MF + Vorschau, siehe `printcolor/pipeline.py`).

`image_to_3d` und `print_colors` kehren sofort zurück bzw. laufen synchron in einem Thread: `image_to_3d` prüft nur
Eingaben, Pfad und Bild und legt den Auftrag an; gerechnet wird im periodischen Job (`engine.tick`). `print_colors`
rechnet (GLB entpacken, Clustern, 3MF schreiben) direkt in `asyncio.to_thread`, weil die Rechnung nur Sekunden dauert
und keinen GPU-Rechner braucht. Es gibt hier keinen Netzaufruf – ohne eingerichtetes Backend scheitert `image_to_3d`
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
import re
from pathlib import Path

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from . import backends, clock, engine, images, post, store, web3d
from .errors import Bild3dError
from .tools_common import fail as _fail, require_allowed as _require_allowed, workspace_of as _workspace
from .printcolor import pipeline as printcolor_pipeline

MIN_TRIANGLES, MAX_TRIANGLES, DEFAULT_TRIANGLES = 1000, 100_000, 20_000
DEFAULT_HEIGHT_M, MAX_HEIGHT_M = 1.0, 100.0
MAX_VIEWS = 3
MAX_PROMPT_CHARS = 2000
MAX_ACTIVE_PER_USER = 5
LIST_LIMIT = 20
QUALITIES = ("fast", "good")

MIN_PRINT_COLORS, MAX_PRINT_COLORS, DEFAULT_PRINT_COLORS = 1, 9, printcolor_pipeline.DEFAULT_COLORS
MAX_PALETTE_COLORS = 9
MIN_HEIGHT_MM, MAX_HEIGHT_MM = 1.0, MAX_HEIGHT_M * 1000.0
_HEX_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

_STATE_TEXT = {
    "queued": "wartet",
    "running": "wird berechnet",
    "post": "wird abgelegt",
    "done": "fertig",
    "failed": "fehlgeschlagen",
    "cancelled": "abgebrochen",
}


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

def _palette(value: object) -> list[str] | None:
    if value is None:
        return None
    if not isinstance(value, list) or not value:
        raise Bild3dError("bild3d_bad_input", "palette muss eine nicht-leere Liste von Hex-Farben sein")
    if len(value) > MAX_PALETTE_COLORS:
        raise Bild3dError("bild3d_bad_input", f"palette darf höchstens {MAX_PALETTE_COLORS} Farben enthalten")
    out = []
    for item in value:
        if not isinstance(item, str) or not _HEX_RE.match(item):
            raise Bild3dError("bild3d_bad_input", "jede Palettenfarbe muss `#rrggbb` sein")
        out.append(item.lower())
    return out


def _positive_float(value: object, name: str, low: float, high: float) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise Bild3dError("bild3d_bad_input", f"{name} muss eine Zahl sein")
    number = float(value)
    if not math.isfinite(number) or not low <= number <= high:
        raise Bild3dError("bild3d_bad_input", f"{name} muss zwischen {low:g} und {high:g} liegen")
    return number


def _print_colors(args: dict, ctx: ToolContext) -> dict:
    _require_allowed(ctx)
    model = args.get("model")
    if not isinstance(model, str) or not model.strip():
        raise Bild3dError("bild3d_bad_input", "model (Pfad zum GLB im Workspace) fehlt")
    palette = _palette(args.get("palette"))
    colors = _int_in_range(args.get("colors"), "colors", MIN_PRINT_COLORS, MAX_PRINT_COLORS, DEFAULT_PRINT_COLORS)
    min_island_mm2 = None
    if args.get("min_island_mm2") is not None:
        min_island_mm2 = _positive_float(args.get("min_island_mm2"), "min_island_mm2", 0.0, 1_000_000.0)
    height_mm = None
    if args.get("height_mm") is not None:
        height_mm = _positive_float(args.get("height_mm"), "height_mm", MIN_HEIGHT_MM, MAX_HEIGHT_MM)
    workspace = _workspace(ctx)
    print_model = args.get("print_model")
    if print_model is not None and (not isinstance(print_model, str) or not print_model.strip()):
        raise Bild3dError("bild3d_bad_input", "print_model muss ein Pfad zur .stl aus print_prepare sein")
    result = printcolor_pipeline.run(workspace, model, colors=colors, palette=palette,
                                      min_island_mm2=min_island_mm2, height_mm=height_mm, print_model_rel=print_model)
    return result


async def _print_colors_tool(args: dict, ctx: ToolContext) -> ToolResult:
    try:
        return ToolResult.ok(await asyncio.to_thread(_print_colors, args or {}, ctx))
    except Bild3dError as err:
        return _fail(err)


PRINT_COLORS = Tool(
    name="print_colors",
    description=(
        "Zerlegt ein fertiges, texturiertes 3D-Modell (`.glb` im Workspace, z. B. aus `image_to_3d`) in Druckfarben: "
        "je Farbe ein Teil in einem 3MF (`Metadata/model_settings.config` ordnet Teil 1..N den Extrudern zu) plus eine "
        "Vorschau-GLB mit Flächenfarben. Farben entweder per `colors` (k-means, 1–9) oder per `palette` (eigene "
        "Hex-Farben, höchstens 9) bestimmen; kleine Farbinseln werden automatisch an die Nachbarfarbe angehängt. "
        "Bambu Studio übernimmt aus dem 3MF nur die Teil-Zuordnung, nicht die Filamentfarbe selbst – die stellt man "
        "in Bambu Studio ein. Ergebnis liegt unter `models/<name>.colors.3mf`, `…colors.glb` und `…colors.json` im "
        "Workspace."),
    schema={
        "type": "object",
        "properties": {
            "model": {"type": "string", "description": "Pfad zum texturierten GLB, relativ zum Workspace."},
            "print_model": {"type": "string", "description": (
                "Empfohlen für den Druck: Pfad zur .stl aus print_prepare (geschlossenes Netz, gleiche Höhe). Die Farben "
                "werden darauf übertragen – sonst ist das 3MF nicht geschlossen (offene Kanten).")},
            "colors": {"type": "integer", "minimum": MIN_PRINT_COLORS, "maximum": MAX_PRINT_COLORS,
                       "default": DEFAULT_PRINT_COLORS,
                       "description": "Anzahl Druckfarben (k-means), wenn keine `palette` angegeben ist."},
            "palette": {"type": "array", "items": {"type": "string"}, "maxItems": MAX_PALETTE_COLORS,
                        "description": "Optional: eigene Filamentfarben als Hex (`#rrggbb`, höchstens 9) statt `colors`."},
            "min_island_mm2": {"type": "number", "exclusiveMinimum": 0,
                                "description": "Optional: Schwelle für die Inselglättung in mm² "
                                                "(Standard: 0,2 % der Gesamtfläche)."},
            "height_mm": {"type": "number", "minimum": MIN_HEIGHT_MM, "maximum": MAX_HEIGHT_MM,
                          "description": "Optional: Höhe des Modells in mm "
                                          "(Standard: aus der `.json` des Modells oder 100 mm)."},
        },
        "required": ["model"],
    },
    execute=_print_colors_tool,
    category="3d",
)

from .printprep_tools import PRINT_PREPARE, PRINT_PREPARE_STATUS  # noqa: E402  (printprep_tools importiert tools_common, nicht tools)

ALL_TOOLS = (IMAGE_TO_3D, IMAGE_TO_3D_STATUS, WEB3D_VENDOR, PRINT_COLORS, PRINT_PREPARE, PRINT_PREPARE_STATUS)
