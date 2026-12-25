"""Eigene Klangbänke eines Projekts unter ``tonstudio/soundfonts/`` (SPEC-STUDIO.md §7).

Ablage: file_store.py. Wer welche Bank benutzt und das Löschen: soundfont_use.py.
"""
from __future__ import annotations

from pathlib import Path
from typing import BinaryIO

from . import storage
from .file_store import FileStore
from .soundfont_check import check
from .uploads import UploadRejected

BUILTIN = Path(__file__).resolve().parent / "assets" / "FluidR3Mono_GM.sf3"
EXTENSIONS = ("sf2", "sf3")
MAX_BYTES = 60 * 1024 * 1024

_store = FileStore(storage.soundfonts_dir, EXTENSIONS)
find = _store.find
open_file = _store.open
listing = _store.listing
remove = _store.remove


def add(project_id: str, filename: str, source: BinaryIO, *, user: str) -> dict:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in EXTENSIONS:
        raise UploadRejected("Format nicht unterstützt (erlaubt: sf2, sf3)")
    check(source)
    return _store.add(project_id, ext, filename, source, user=user)
