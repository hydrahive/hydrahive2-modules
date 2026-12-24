"""Bibliothek: Quellen eines Projekts (SPEC.md §4).

- Eigene Clips unter ``tonstudio/clips/`` (erzeugt oder hochgeladen), mit Sidecar.
- Projekt-Audio aus festen Quellordnern: siehe ``sources.py`` (Namen, Duplikate, Umbenennen).
- Aufnahmen vom Mikrofon unter ``tonstudio/recordings/``: siehe ``recordings.py``.
- Hochladen: Endung, Größe UND Inhalt (ffprobe) prüfen. Gespeichert unter einer neuen ID, Originalname im Sidecar.
- Löschen: nur eigene Clips und Aufnahmen, nie Projektdateien.
"""
from __future__ import annotations

import asyncio
import json
from datetime import datetime, timezone
from pathlib import Path

from . import recording_parts, recordings, storage
from ._ffprobe import probe_audio
from .nofollow import replace_file
from .sources import LabelError, dedupe, files_in, load_labels, project_audio, set_label

__all__ = ["LabelError", "UploadError", "add_upload", "delete_clip", "files_in", "list_sources", "set_label",
           "write_sidecar"]

class UploadError(ValueError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def write_sidecar(clip: Path, meta: dict) -> None:
    replace_file(clip.with_suffix(".json"), json.dumps(meta, ensure_ascii=False, indent=2).encode())


def _read_sidecar(clip: Path) -> dict:
    try:
        return json.loads(storage.read_own(clip.with_suffix(".json")).decode())
    except (OSError, ValueError):
        return {}


def _own_clips(project_id: str) -> list[dict]:
    out = []
    for p in storage.clips_dir(project_id).iterdir():
        if p.is_file() and storage.audio_ext(p.name) and storage.is_valid_id(p.stem) and not storage.is_recording(storage.rel_to_workspace(project_id, p)):
            meta = _read_sidecar(p)
            out.append({
                "source_rel": storage.rel_to_workspace(project_id, p), "origin": meta.get("origin", "upload"),
                "name": meta.get("name") or p.name, "duration": meta.get("duration"),
                "model": meta.get("model"), "backend": meta.get("backend"), "prompt": meta.get("prompt"),
                "created_at": meta.get("created_at"), "size_bytes": p.stat().st_size, "group": "tonstudio",
            })
    return out


async def list_sources(project_id: str) -> list[dict]:
    await asyncio.to_thread(recording_parts.drop_expired, project_id)          # wartet auf die Sperre
    own = _own_clips(project_id) + recordings.listing(project_id)
    proj, paths = await project_audio(project_id)
    paths.update({i["source_rel"]: storage.workspace_root(project_id) / i["source_rel"] for i in own})
    items = dedupe(own + proj, paths)
    labels = load_labels(project_id)
    for it in items:
        it.setdefault("copies", [])
        if labels.get(it["source_rel"]):
            it["name"] = labels[it["source_rel"]]
        it["named"] = bool(labels.get(it["source_rel"])) or it.get("named", it["name"] != Path(it["source_rel"]).name)
    items.sort(key=lambda i: i.get("created_at") or "", reverse=True)
    return items


async def add_upload(project_id: str, filename: str, data: bytes, *, user: str) -> dict:
    if len(data) > storage.MAX_UPLOAD_BYTES:
        raise UploadError(f"Datei zu groß (höchstens {storage.MAX_UPLOAD_BYTES // (1024 * 1024)} MB)")
    ext = storage.audio_ext(filename or "")
    if not ext:
        raise UploadError(f"Format nicht unterstützt (erlaubt: {', '.join(storage.AUDIO_EXT)})")
    clip_id = storage.new_id()
    clip = storage.clips_dir(project_id) / f"{clip_id}.{ext}"
    clip.write_bytes(data)
    info = await probe_audio(clip)
    if info is None:
        clip.unlink(missing_ok=True)
        raise UploadError("Die Datei enthält kein lesbares Audio")
    name = Path(filename).name[:200]
    meta = {"origin": "upload", "name": name, "created_at": _now(), "created_by": user, **info}
    write_sidecar(clip, meta)
    return {"source_rel": storage.rel_to_workspace(project_id, clip), "origin": "upload", "name": name,
            "duration": info["duration"], "created_at": meta["created_at"]}


def delete_clip(project_id: str, source_rel: str) -> bool:
    """Nur eigene Clips (``tonstudio/clips/<id>.<ext>``) und Aufnahmen löschen. Projektdateien bleiben immer unberührt."""
    if storage.leads_to_recording(project_id, source_rel):
        return recordings.remove(project_id, source_rel)
    path = storage.safe_under(storage.workspace_root(project_id), source_rel)
    clips = storage.clips_dir(project_id).resolve()
    if path is None or path.parent != clips or not path.is_file() or not storage.is_valid_id(path.stem):
        return False
    path.unlink()
    path.with_suffix(".json").unlink(missing_ok=True)
    return True
