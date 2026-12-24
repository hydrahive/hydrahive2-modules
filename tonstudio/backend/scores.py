"""Originale importierter MIDI-Dateien unter ``tonstudio/scores/`` (SPEC-STUDIO.md §4). Unveränderlich.

Umgewandelt wird im Browser (frontend/midi/). Der Server prüft nur Kopf und Länge der Spuren und bewahrt die Datei auf.
"""
from __future__ import annotations

import os
import struct
from pathlib import Path
from typing import BinaryIO

from . import storage
from .file_store import FileStore
from .uploads import UploadRejected

MAX_BYTES = 10 * 1024 * 1024
# Originale lassen sich nicht löschen, deshalb braucht die Ablage eine Grenze. Übliche Dateien haben unter 200 KB.
_store = FileStore(storage.scores_dir, ("mid",), max_files=2000, max_total=500 * 1024 * 1024)
open_file = _store.open


def _with_path(project_id: str, score: dict) -> dict:
    path: Path = storage.scores_dir(project_id) / f"{score['id']}.mid"
    return {**score, "source_rel": storage.rel_to_workspace(project_id, path)}


def listing(project_id: str) -> list[dict]:
    return [_with_path(project_id, s) for s in _store.listing(project_id)]


def check(f: BinaryIO) -> None:
    size = f.seek(0, os.SEEK_END)
    f.seek(0)
    head = f.read(14)
    if head[:4] != b"MThd":
        raise UploadRejected("Die Datei ist keine MIDI-Datei")
    if len(head) < 14:
        raise UploadRejected("Die MIDI-Datei ist unvollständig")
    length, kind, tracks, division = struct.unpack(">IHHH", head[4:])
    if length != 6 or kind > 1 or not tracks or not division or division & 0x8000:
        raise UploadRejected("Diese Art von MIDI-Datei wird nicht unterstützt (nur Typ 0 und 1 mit Taktschlägen)")
    pos = 14
    for _ in range(tracks):
        f.seek(pos)
        chunk = f.read(8)
        if len(chunk) < 8 or chunk[:4] != b"MTrk":
            raise UploadRejected("Die MIDI-Datei ist beschädigt (Spur fehlt)")
        pos += 8 + struct.unpack(">I", chunk[4:])[0]
        if pos > size:
            raise UploadRejected("Die MIDI-Datei ist unvollständig (Spur abgeschnitten)")


def add(project_id: str, filename: str, source: BinaryIO, *, user: str) -> dict:
    check(source)
    return _with_path(project_id, _store.add(project_id, "mid", filename, source, user=user))
