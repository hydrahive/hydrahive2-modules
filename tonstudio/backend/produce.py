"""Produzieren (SPEC-STUDIO.md §6.7): Der Browser rendert die Noten, ein Musikmodell macht daraus eine Aufnahme.

- Die Vorlage kommt als WAV, wird MP3 und liegt als Clip mit Herkunft ``template`` in der Bibliothek. Nur solche Clips
  gehen hinaus, nie eine andere Datei des Projekts. Einzige Ausnahme: eine Fassung zum Nachbearbeiten (produce_edit.py).
- Der Auftrag läuft im Hintergrund weiter, auch wenn die Seite zugeht. Aufträge stehen nur im Speicher: Nach einem
  Neustart fehlt die Liste, fertige Aufnahmen liegen trotzdem in der Bibliothek.
- Dieselbe ``job_id`` bestellt nie zweimal, jede Bestellung kostet Geld.
"""
from __future__ import annotations

import asyncio
import logging
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO

from . import providers, storage
from ._ffprobe import probe_audio, run
from .library import _read_sidecar, write_sidecar
from .uploads import UploadRejected, display_name

logger = logging.getLogger(__name__)

# Grenzen von Google für eine Vorlage
MIN_S, MAX_S = 3.0, 307.0
MAX_RUNNING = 4
KEEP = 20
MAX_CONVERTING = 2

_jobs: dict[str, dict[str, dict]] = {}
_converting = asyncio.Semaphore(MAX_CONVERTING)          # weitere Vorlagen warten, sonst liefe je Upload ein ffmpeg
_tasks: set[asyncio.Task] = set()          # sonst räumt Python laufende Aufträge weg


class Busy(RuntimeError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


async def _to_mp3(wav: Path, mp3: Path) -> bool:
    # ``-f wav``: Sonst öffnete ffmpeg auch Wiedergabelisten, die auf andere Dateien oder Adressen zeigen.
    try:
        code, _ = await run(
            "ffmpeg", "-v", "error", "-nostdin", "-y", "-f", "wav", "-i", str(wav), "-t", str(MAX_S + 1), "-vn", "-ac", "2",
            "-ar", "48000", "-c:a", "libmp3lame", "-b:a", "192k", "-f", "mp3", str(mp3))
    except TimeoutError:
        return False
    return code == 0


async def add_template(project_id: str, filename: str, source: BinaryIO, *, user: str) -> dict:
    clip = storage.clips_dir(project_id) / f"{storage.new_id()}.mp3"
    async with _converting:
        return await _convert(project_id, clip, filename, source, user)


async def _convert(project_id: str, clip: Path, filename: str, source: BinaryIO, user: str) -> dict:
    with tempfile.TemporaryDirectory(prefix="tonstudio-") as tmp:
        wav, mp3 = Path(tmp) / "vorlage.wav", Path(tmp) / "vorlage.mp3"

        def copy() -> None:
            source.seek(0)
            with wav.open("wb") as out:
                while chunk := source.read(1024 * 1024):
                    out.write(chunk)

        await asyncio.to_thread(copy)
        info = await probe_audio(mp3) if await _to_mp3(wav, mp3) else None
        if info is None:
            raise UploadRejected("Die Vorlage enthält kein lesbares Audio")
        if not MIN_S <= info["duration"] <= MAX_S + 0.1:
            raise UploadRejected("Die Vorlage muss zwischen 3 Sekunden und 5:07 Minuten lang sein")
        clip.write_bytes(mp3.read_bytes())
    name = display_name(filename) or "Vorlage"
    write_sidecar(clip, {"origin": "template", "name": name, "created_at": _now(), "created_by": user, **info})
    return {"source_rel": storage.rel_to_workspace(project_id, clip), "duration": info["duration"], "name": name}


def template_path(project_id: str, source_rel: str) -> Path | None:
    """Nur Clips mit Herkunft ``template``. Aufnahmen vom Mikrofon nie, egal was in ihrer Begleitdatei steht oder wohin ``clips/`` zeigt."""
    path = storage.safe_under(storage.workspace_root(project_id), source_rel)
    if path is None or storage.leads_to_recording(project_id, source_rel) or path.parent != storage.clips_dir(project_id).resolve() or not path.is_file():
        return None
    return path if _read_sidecar(path).get("origin") == "template" else None


def listing(project_id: str) -> list[dict]:
    """Neueste zuerst"""
    return list(reversed(_jobs.get(project_id, {}).values()))


async def start(project_id: str, order: dict, template: Path, *, user: str) -> dict:
    """``order``: job_id, model, prompt, name, song_id, from_s, template_rel. Dürfen fehlen: lyrics_version, template_gain_db, vocals, edit"""
    jobs = _jobs.setdefault(project_id, {})
    if known := jobs.get(order["job_id"]):
        return known
    if sum(j["state"] == "running" for j in jobs.values()) >= MAX_RUNNING:
        raise Busy
    # Vor dem ersten ``await`` eintragen: So findet eine zweite gleiche Anfrage den Auftrag schon.
    job = jobs[order["job_id"]] = {**order, "state": "running", "code": None, "message": "", "result": None,
                                   "created_at": _now()}
    for old in [k for k, j in jobs.items() if j["state"] != "running"][:max(0, len(jobs) - KEEP)]:
        del jobs[old]
    task = asyncio.create_task(_run(project_id, job, template, user))
    _tasks.add(task)
    task.add_done_callback(_tasks.discard)
    return job


async def _run(project_id: str, job: dict, template: Path, user: str) -> None:
    try:
        model, backend = await providers.resolve(job["model"])
        if not model.audio_ref:
            raise providers.ProviderError("Dieses Modell nimmt keine Vorlage an.")
        made = await backend.arrange(model.id, job["prompt"], await asyncio.to_thread(storage.read_own, template))
        clip = storage.clips_dir(project_id) / f"{storage.new_id()}.{made.ext}"
        await asyncio.to_thread(clip.write_bytes, made.audio)
        info = await probe_audio(clip)
        if info is None:
            clip.unlink(missing_ok=True)
            raise providers.ProviderError("Der Anbieter hat kein lesbares Audio geliefert.", "empty")
        write_sidecar(clip, {
            "origin": "generated", "name": job["name"], "backend": backend.name, "model": model.id, "prompt": made.prompt,
            "template_rel": job["template_rel"], "song_id": job["song_id"], "lyrics_version": job.get("lyrics_version"), "returned_text": made.text,
            "vocals": job.get("vocals"), "edit": job.get("edit"), "from_s": job["from_s"], "template_gain_db": job.get("template_gain_db"),
            "price_note": model.price_note, "license_note": model.license_note, "created_at": _now(), "created_by": user,
            **info})
        job.update(state="done", result={"source_rel": storage.rel_to_workspace(project_id, clip),
                                         "duration": info["duration"]})
    except FileNotFoundError:
        job.update(state="error", code="failed", message="Die Vorlage gibt es nicht mehr.")
    except providers.UnknownModel:
        job.update(state="error", code="failed", message="Dieses Modell gibt es nicht mehr.")
    except providers.ProviderError as e:
        job.update(state="error", code=e.code, message=str(e))
    except Exception:          # noqa: BLE001 – ohne Eintrag wartete die Oberfläche ewig
        logger.exception("tonstudio Produzieren %s gescheitert", job["job_id"])
        job.update(state="error", code="failed", message="Unerwarteter Fehler, Einzelheiten stehen im Server-Protokoll.")
