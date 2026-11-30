"""Lokales ComfyUI-Backend der 3D-Werkstatt (Zieldokument bild3d.md 4.5, Weg „lokal“).

Ein dünner, eigener Client für die ComfyUI-HTTP-Schnittstelle. Er rechnet den gemessenen Hunyuan-3D-2.1-Ablauf
(`workflows/hunyuan21.json`, nur eingebaute ComfyUI-Knoten) und liefert das rohe GLB; Vereinfachen, Ausrichten und
Verkleinern macht danach `mesh.process`.

**Adresse (`api_base`)** – nie aus einem Auftrag, nie aus Werkzeug-Eingaben: sie kommt allein aus der Runtime-Konfiguration
des Kerns (`llm.json` → `media_backends`, Eintrag vom Typ `comfyui`, bevorzugt mit der ID `local-gpu`; `configured_backend`).
Erlaubt ist nur ein lokaler Weg: `http://127.0.0.1[:port]` oder `http://localhost[:port]`, ohne Zugangsdaten, Pfad oder Query.
Alles andere lehnt `validate_api_base` mit `bild3d_backend_not_local` ab, **bevor** irgendein Netzaufruf stattfindet. Der Client
folgt keinen Weiterleitungen und liest keine Proxy-Einstellungen aus der Umgebung.

**Modell** – `submit` fragt zuerst `GET /object_info/ImageOnlyCheckpointLoader` und prüft, ob der Checkpoint des Ablaufs dort
vorhanden ist. Fehlt er, endet der Auftrag mit `bild3d_model_missing`; es wird nichts geladen und nichts an `/prompt` geschickt.

**Fehler** – jeder Verbindungs- oder HTTP-Fehler wird zu `bild3d_backend_unreachable` (nur Fehlerart und Statuscode im Detail,
nie Antworttexte oder Adressen). Antworten von ComfyUI gelten als nicht vertrauenswürdig: Dateinamen und Unterordner aus
`/history` werden geprüft, das Ergebnis wird beim Lesen auf `post.MAX_GLB_BYTES` begrenzt.

Ablauf je Auftrag: Bild hochladen (`POST /upload/image`) → Ablauf einsetzen und abgeben (`POST /prompt`) → `poll` fragt
`/history/<id>` (und `/queue`, um „läuft/wartet“ von „unbekannt“ zu unterscheiden) → `fetch_result` holt das GLB über `/view`.
Der Zustand liegt nur in der Referenz (`prompt_id`); nach einem Neustart des Servers findet das Modul den Auftrag wieder.
"""
from __future__ import annotations

import copy
import hashlib
import json
import logging
from functools import lru_cache
from pathlib import Path, PurePosixPath
from urllib.parse import urlsplit

import httpx

from .backends import Backend, BackendStatus, JobSpec
from .errors import Bild3dError
from .post import MAX_GLB_BYTES

logger = logging.getLogger(__name__)

WORKFLOW_FILE = Path(__file__).resolve().parents[1] / "workflows" / "hunyuan21.json"
PREFERRED_ID = "local-gpu"
LOCAL_HOSTS = ("127.0.0.1", "localhost")
STEPS = {"fast": 20, "good": 30}
CHECKPOINT_LOADER = "ImageOnlyCheckpointLoader"
MAX_JSON_BYTES = 4 * 1024 * 1024
_EXT = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp"}
_TIMEOUT = httpx.Timeout(20.0, connect=5.0)
_UPLOAD_TIMEOUT = httpx.Timeout(60.0, connect=5.0)
_VIEW_TIMEOUT = httpx.Timeout(120.0, connect=5.0)


def _unreachable(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_backend_unreachable", detail)


# ---------- Adresse ----------

def validate_api_base(api_base: object) -> str:
    """Die geprüfte, normalisierte Adresse (`http://127.0.0.1[:port]`) oder `bild3d_backend_not_local`."""
    def bad(why: str) -> Bild3dError:
        return Bild3dError("bild3d_backend_not_local", why)

    if not isinstance(api_base, str) or not api_base.strip():
        raise bad("keine Adresse eingetragen")
    try:
        parts = urlsplit(api_base.strip())
        port = parts.port
    except ValueError:
        raise bad("Adresse ist ungültig") from None
    if parts.scheme != "http":
        raise bad("nur http erlaubt")
    if parts.hostname not in LOCAL_HOSTS:
        raise bad("Rechner ist nicht lokal")
    if parts.username is not None or parts.password is not None:
        raise bad("Zugangsdaten in der Adresse sind nicht erlaubt")
    if parts.path not in ("", "/") or parts.query or parts.fragment:
        raise bad("Pfad, Query oder Fragment sind nicht erlaubt")
    return f"http://127.0.0.1:{port}" if port else "http://127.0.0.1"


# ---------- Ablauf ----------

@lru_cache(maxsize=1)
def _workflow_template() -> str:
    return WORKFLOW_FILE.read_text(encoding="utf-8")


def workflow_template() -> dict:
    return json.loads(_workflow_template())


def checkpoint_name() -> str:
    return str(workflow_template()["1"]["inputs"]["ckpt_name"])


def seed_for(job_id: str) -> int:
    """Fester Seed je Auftrag (gleicher Auftrag = gleicher Seed), 0 … 2^32-1."""
    return int(hashlib.sha256(job_id.encode("utf-8")).hexdigest()[:8], 16)


def build_workflow(*, image_name: str, seed: int, steps: int, prefix: str) -> dict:
    """Ablauf mit eingesetzten Platzhaltern (`__IMAGE__`, `__SEED__`, `__STEPS__`, `__PREFIX__`); die Vorlage bleibt unverändert."""
    values = {"__IMAGE__": image_name, "__SEED__": int(seed), "__STEPS__": int(steps), "__PREFIX__": prefix}
    graph = copy.deepcopy(workflow_template())
    for node in graph.values():
        for key, value in node["inputs"].items():
            if isinstance(value, str) and value in values:
                node["inputs"][key] = values[value]
    left = [v for n in graph.values() for v in n["inputs"].values() if isinstance(v, str) and v.startswith("__")]
    if left:
        raise Bild3dError("bild3d_backend_error", "Ablauf hat unersetzte Platzhalter")
    return graph


# ---------- Antworten von ComfyUI (nicht vertrauenswürdig) ----------

def _json(resp: httpx.Response) -> dict:
    if resp.status_code >= 300:                      # auch Weiterleitungen: es wird keiner gefolgt
        raise _unreachable(f"HTTP {resp.status_code}")
    if len(resp.content) > MAX_JSON_BYTES:
        raise _unreachable("Antwort ist zu groß")
    try:
        data = resp.json()
    except ValueError:
        raise _unreachable("Antwort ist kein JSON") from None
    if not isinstance(data, dict):
        raise _unreachable("Antwort hat ein unerwartetes Format")
    return data


def _safe_file(item: object) -> dict | None:
    """Datei-Verweis aus der History nur, wenn er harmlos aussieht: Basisname `*.glb`, Unterordner ohne `..`, Typ `output`."""
    if not isinstance(item, dict):
        return None
    name, sub, kind = item.get("filename"), item.get("subfolder", ""), item.get("type", "output")
    if not isinstance(name, str) or not name.lower().endswith(".glb") or Path(name).name != name or "\\" in name:
        return None
    if not isinstance(sub, str) or "\\" in sub or "\x00" in sub or sub.startswith("/") or ".." in PurePosixPath(sub).parts:
        return None
    if kind != "output":
        return None
    return {"filename": name, "subfolder": sub, "type": "output"}


def find_glb(entry: dict) -> dict | None:
    """Das GLB aus einem History-Eintrag. SaveGLB (Knoten 10) zuerst; sonst jede Ausgabeliste, egal unter welchem Schlüssel."""
    outputs = entry.get("outputs") if isinstance(entry, dict) else None
    if not isinstance(outputs, dict):
        return None
    ordered = sorted(outputs.items(), key=lambda kv: kv[0] != "10")
    for _node, out in ordered:
        if not isinstance(out, dict):
            continue
        for items in out.values():
            if isinstance(items, list):
                for item in items:
                    safe = _safe_file(item)
                    if safe:
                        return safe
    return None


class ComfyUIBackend(Backend):
    name = "comfyui"

    def __init__(self, api_base: object) -> None:
        self._raw_base = api_base                      # geprüft wird bei jedem Aufruf, nicht erst hier

    def _base(self) -> str:
        return validate_api_base(self._raw_base)

    async def _request(self, method: str, path: str, *, timeout: httpx.Timeout = _TIMEOUT, **kwargs) -> httpx.Response:
        base = self._base()                            # nicht lokal → Fehler, bevor es einen Netzaufruf gibt
        try:
            async with httpx.AsyncClient(timeout=timeout, follow_redirects=False, trust_env=False) as client:
                return await client.request(method, f"{base}{path}", **kwargs)
        except httpx.HTTPError as exc:
            raise _unreachable(type(exc).__name__) from None

    async def _model_present(self) -> bool:
        data = _json(await self._request("GET", f"/object_info/{CHECKPOINT_LOADER}"))
        try:
            names = data[CHECKPOINT_LOADER]["input"]["required"]["ckpt_name"][0]
        except (KeyError, IndexError, TypeError):
            raise _unreachable("object_info hat ein unerwartetes Format") from None
        return isinstance(names, list) and checkpoint_name() in names

    async def submit(self, spec: JobSpec) -> str:
        if not await self._model_present():                  # nur prüfen, nie laden
            raise Bild3dError("bild3d_model_missing", checkpoint_name())
        ext = _EXT.get(spec.image.fmt, "png")
        upload = await self._request(
            "POST", "/upload/image", timeout=_UPLOAD_TIMEOUT,
            files={"image": (f"bild3d-{spec.job_id}.{ext}", spec.image.data, spec.image.mime)},
            data={"type": "input", "overwrite": "true"})
        info = _json(upload)
        name, sub = info.get("name"), info.get("subfolder") or ""
        if not isinstance(name, str) or not name or Path(name).name != name or not isinstance(sub, str):
            raise _unreachable("Upload-Antwort ist ungültig")
        graph = build_workflow(image_name=f"{sub}/{name}" if sub else name, seed=seed_for(spec.job_id),
                               steps=STEPS.get(spec.quality, STEPS["fast"]), prefix=f"bild3d/{spec.job_id}")
        data = _json(await self._request("POST", "/prompt", json={"prompt": graph, "client_id": f"bild3d-{spec.job_id}"}))
        prompt_id = data.get("prompt_id")
        if not isinstance(prompt_id, str) or not prompt_id or len(prompt_id) > 100:
            raise _unreachable("Antwort ohne prompt_id")
        return prompt_id

    async def _queue_state(self, ref: str) -> str | None:
        """`running`, `pending` oder None (nicht in der Warteschlange)."""
        queue = _json(await self._request("GET", "/queue"))
        for key, state in (("queue_running", "running"), ("queue_pending", "pending")):
            for row in queue.get(key) or []:
                if isinstance(row, (list, tuple)) and len(row) > 1 and row[1] == ref:
                    return state
        return None

    async def poll(self, ref: str) -> BackendStatus:
        history = _json(await self._request("GET", f"/history/{ref}"))
        entry = history.get(ref)
        if isinstance(entry, dict):
            status = entry.get("status") if isinstance(entry.get("status"), dict) else {}
            if status.get("status_str") == "error":
                return BackendStatus("failed", error_code="comfyui_error")
            if find_glb(entry) is not None:
                return BackendStatus("done", progress=1.0)
            if status.get("completed"):
                return BackendStatus("failed", error_code="no_glb")      # fertig, aber ohne GLB
        if await self._queue_state(ref) is not None:
            return BackendStatus("running", progress=0.0)
        if isinstance(entry, dict):
            return BackendStatus("running", progress=0.0)               # in der History, noch ohne Ergebnis
        return BackendStatus("unknown")                                  # weder History noch Warteschlange: ComfyUI kennt ihn nicht

    async def fetch_result(self, ref: str) -> bytes:
        history = _json(await self._request("GET", f"/history/{ref}"))
        entry = history.get(ref)
        found = find_glb(entry) if isinstance(entry, dict) else None
        if found is None:
            raise Bild3dError("bild3d_backend_lost", "kein Ergebnis")
        base = self._base()
        try:
            async with httpx.AsyncClient(timeout=_VIEW_TIMEOUT, follow_redirects=False, trust_env=False) as client:
                async with client.stream("GET", f"{base}/view", params=found) as resp:
                    if resp.status_code >= 300:
                        raise _unreachable(f"HTTP {resp.status_code}")
                    chunks: list[bytes] = []
                    total = 0
                    async for block in resp.aiter_bytes():
                        total += len(block)
                        if total > MAX_GLB_BYTES:
                            raise Bild3dError("bild3d_post_failed", "Ergebnis ist zu groß")
                        chunks.append(block)
        except httpx.HTTPError as exc:
            raise _unreachable(type(exc).__name__) from None
        if not total:
            raise Bild3dError("bild3d_backend_lost", "leeres Ergebnis")
        return b"".join(chunks)

    async def cancel(self, ref: str) -> None:
        state = await self._queue_state(ref)
        if state == "running":
            # Nur unseren Lauf unterbrechen (ComfyUI ≥ 0.3: `prompt_id` begrenzt die Unterbrechung).
            await self._request("POST", "/interrupt", json={"prompt_id": ref})
        elif state == "pending":
            await self._request("POST", "/queue", json={"delete": [ref]})


# ---------- Konfiguration ----------

def _load_config() -> dict:
    """llm.json des Kerns (mtime-Cache dort). Eigene Funktion, damit Tests die Konfiguration ersetzen können."""
    from hydrahive.llm._config import load_config

    return load_config()


def configured_backend() -> ComfyUIBackend | None:
    """Das lokale ComfyUI-Backend aus `media_backends` (Typ `comfyui`, `local-gpu` zuerst) oder None, wenn keins eingetragen ist.

    Ist ein Eintrag da, aber seine Adresse nicht lokal, kommt trotzdem ein Backend zurück – es lehnt jeden Aufruf mit
    `bild3d_backend_not_local` ab (ohne Netzaufruf), damit der Admin den Grund sieht statt „kein Backend“.
    """
    try:
        entries = [b for b in (_load_config().get("media_backends") or []) if isinstance(b, dict) and b.get("type") == "comfyui"]
    except Exception:                                                  # noqa: BLE001 – kaputte Konfiguration = kein Backend
        logger.warning("bild3d: llm.json nicht lesbar")
        return None
    if not entries:
        return None
    chosen = next((b for b in entries if b.get("id") == PREFERRED_ID), entries[0])
    return ComfyUIBackend(chosen.get("api_base"))
