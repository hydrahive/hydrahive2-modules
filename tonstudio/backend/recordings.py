"""Fertige Aufnahmen vom Mikrofon: auflisten, öffnen, löschen. Angenommen werden sie in recording_parts.py.

    recordings/<id>.flac           fertig und unveränderlich, daneben <id>.json mit Name, Dauer, Zeit und Nutzer
    recordings/unfinished/<id>/    angefangen, siehe recording_parts.py

Nichts hieraus darf zu einem Musikmodell. Dass etwas vom Mikrofon stammt, sagt allein der Ordner (``storage.is_recording``).
Gearbeitet wird nur über geöffnete Ordner, Verknüpfungen zählen wie „nicht da“ (nofollow.py)."""
from __future__ import annotations

import os
import re
from typing import BinaryIO

from pydantic import BaseModel, Field

from . import storage
from .export_places import read
from .exports import ExportError
from .nofollow import Folder, Untrusted

_FILE = re.compile(r"([a-f0-9]{32})\.flac")


class Recording(BaseModel):
    """Begleitdatei"""
    name: str
    duration: float = Field(ge=0, allow_inf_nan=False)
    channels: int
    sample_rate: int
    created_at: str
    created_by: str


def not_found() -> ExportError:
    return ExportError(404, "recording_not_found", "Diese Aufnahme gibt es nicht oder nicht mehr.")


def audio_name(recording_id: str) -> str:
    return f"{recording_id}.flac"


def rel_of(recording_id: str) -> str:
    return "/".join((*storage.RECORDINGS, audio_name(recording_id)))


def _id_of(source_rel: str) -> str | None:
    """Kennung einer Aufnahme. Nur der eine Pfad gilt, kein Umweg dorthin."""
    folder, _, name = source_rel.rpartition("/")
    found = _FILE.fullmatch(name) if folder == "/".join(storage.RECORDINGS) else None
    return found[1] if found else None


def shelf(project_id: str, *, make: bool = False) -> Folder:
    """Ordner der Aufnahmen. ``FileNotFoundError``, wenn es ihn nicht gibt oder der Weg dorthin eine Verknüpfung ist."""
    with Folder.at(storage.workspace_root(project_id).resolve()) as root:
        if not make:
            return root.sub(*storage.RECORDINGS)
        with root.make(storage.RECORDINGS[0]) as top:
            return top.make(storage.RECORDINGS[1])


def audio_files(own: Folder) -> list[str]:
    return [name for name in own.names() if _FILE.fullmatch(name)]


def describe(own: Folder, recording_id: str) -> Recording | None:
    return read(own, f"{recording_id}.json", Recording)


def listing(project_id: str) -> list[dict]:
    """Einträge für die Bibliothek. Die Herkunft hängt nicht an der Begleitdatei: Fehlt sie, fehlen nur Name und Dauer."""
    try:
        own = shelf(project_id)
    except FileNotFoundError:
        return []
    out = []
    for name in audio_files(own):
        try:
            with own.file(name, linked=True) as audio:
                size = os.fstat(audio.fileno()).st_size
        except FileNotFoundError:
            continue
        info = describe(own, name.removesuffix(".flac"))
        out.append({
            "source_rel": "/".join((*storage.RECORDINGS, name)), "origin": "recording", "name": info.name if info else name,
            "duration": info.duration if info else None, "model": None, "backend": None, "prompt": None,
            "created_at": info.created_at if info else None, "size_bytes": size, "group": "tonstudio"})
    return out


def open_audio(project_id: str, source_rel: str) -> BinaryIO:
    """Fertige Aufnahme zum Lesen, sonst ``FileNotFoundError``"""
    recording_id = _id_of(source_rel)
    if recording_id is None:
        raise Untrusted(source_rel)
    with shelf(project_id) as own:
        return own.file(audio_name(recording_id), linked=True)


def exists(project_id: str, source_rel: str) -> bool:
    try:
        open_audio(project_id, source_rel).close()
    except FileNotFoundError:
        return False
    return True


def remove(project_id: str, source_rel: str) -> bool:
    """Löscht eine fertige Aufnahme samt Begleitdatei. Von einer Verknüpfung verschwindet nur sie selbst."""
    recording_id = _id_of(source_rel)
    if recording_id is None:
        return False
    try:
        with shelf(project_id) as own:
            if own.size(audio_name(recording_id)) is None:
                return False
            own.remove(audio_name(recording_id))
            if f"{recording_id}.json" in own.names():
                own.remove(f"{recording_id}.json")
    except FileNotFoundError:
        return False
    return True
