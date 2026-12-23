"""Eigene Klangbänke eines Projekts (SPEC-STUDIO.md §7).

    tonstudio/soundfonts/<id>.<sf2|sf3>    unverändert wie hochgeladen
    tonstudio/soundfonts/<id>.json         Anzeigename, Größe, SHA-256, Zeit, Nutzer

Der Dateiname des Nutzers ist nur Anzeige. Wer welche Bank benutzt und das Löschen: soundfont_use.py.
"""
from __future__ import annotations

import hashlib
import json
import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO

from python_multipart.exceptions import FormParserError
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException
from starlette.formparsers import MultiPartException
from starlette.requests import Request

from . import storage
from .soundfont_check import SoundfontError, check

EXTENSIONS = ("sf2", "sf3")
MAX_BYTES = 60 * 1024 * 1024
_META = ("name", "size_bytes", "sha256", "created_at", "created_by")
_FORM_OVERHEAD = 64 * 1024          # Trennzeilen und Köpfe des Formulars


class TooLarge(SoundfontError):
    def __init__(self) -> None:
        super().__init__(f"Datei zu groß (höchstens {MAX_BYTES // (1024 * 1024)} MB)")


@asynccontextmanager
async def read_upload(request: Request) -> AsyncIterator[UploadFile]:
    """Formularfeld ``file`` lesen und beim Überschreiten der Grenze sofort abbrechen. ``UploadFile`` als
    Routen-Parameter läge erst vollständig auf der Platte, egal wie groß."""
    limit = MAX_BYTES + _FORM_OVERHEAD
    announced = request.headers.get("content-length", "")
    if announced.isdecimal() and int(announced) > limit:
        raise TooLarge
    received = 0

    async def limited():
        nonlocal received
        message = await request.receive()
        received += len(message.get("body", b""))
        if received > limit:
            raise TooLarge
        return message

    try:
        form = await Request(request.scope, limited).form(max_files=1, max_fields=5)
    except (MultiPartException, HTTPException, FormParserError) as e:      # Starlette < 1.8 reicht den Letzten durch
        raise SoundfontError("Die Übertragung ist unvollständig oder ungültig") from e
    try:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            raise SoundfontError("Es wurde keine Datei übertragen")
        if (file.size or 0) > MAX_BYTES:
            raise TooLarge
        yield file
    finally:
        await form.close()


def _path(project_id: str, name: str) -> Path | None:
    """Datei im Klangbank-Ordner, ``None`` wenn ein Verweis aus dem Projekt herausführt."""
    root = storage.workspace_root(project_id)
    return storage.safe_under(root, str(storage.soundfonts_dir(project_id).relative_to(root) / name))


def find(project_id: str, soundfont_id: str) -> Path | None:
    if not storage.is_valid_id(soundfont_id):
        return None
    paths = (_path(project_id, f"{soundfont_id}.{ext}") for ext in EXTENSIONS)
    return next((p for p in paths if p and p.is_file()), None)


def _describe(project_id: str, soundfont_id: str) -> dict | None:
    meta = _path(project_id, f"{soundfont_id}.json")
    if meta is None or find(project_id, soundfont_id) is None:
        return None
    try:
        data = json.loads(meta.read_text("utf-8"))
        return {"id": soundfont_id, **{k: data[k] for k in _META}}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def listing(project_id: str) -> list[dict]:
    """Neueste zuerst. Bänke ohne lesbare Begleitdatei fehlen: Ohne SHA-256 kann der Browser sie nicht laden."""
    ids = {p.stem for p in storage.soundfonts_dir(project_id).glob("*.json") if storage.is_valid_id(p.stem)}
    found = [d for d in (_describe(project_id, i) for i in ids) if d]
    return sorted(found, key=lambda d: (str(d["created_at"]), d["id"]), reverse=True)


def add(project_id: str, filename: str, source: BinaryIO, *, user: str) -> dict:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in EXTENSIONS:
        raise SoundfontError("Format nicht unterstützt (erlaubt: sf2, sf3)")
    check(source)
    soundfont_id = storage.new_id()
    target, tmp, meta = (_path(project_id, f"{soundfont_id}.{e}") for e in (ext, "upload", "json"))
    if not target or not tmp or not meta:
        raise SoundfontError("Der Klangbank-Ordner führt aus dem Projekt heraus")
    digest, size = hashlib.sha256(), 0
    source.seek(0)
    try:
        with tmp.open("wb") as out:
            while chunk := source.read(1024 * 1024):
                digest.update(chunk)
                size += len(chunk)
                out.write(chunk)
        storage.write_json(meta, {
            "name": "".join(c for c in re.split(r"[\\/]", filename)[-1] if c.isprintable())[:200],
            "size_bytes": size, "sha256": digest.hexdigest(),
            "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "created_by": user})
        tmp.replace(target)
    except BaseException:
        tmp.unlink(missing_ok=True)
        meta.unlink(missing_ok=True)
        raise
    return _describe(project_id, soundfont_id) or {}


def remove(project_id: str, soundfont_id: str) -> None:
    for ext in (*EXTENSIONS, "json"):
        (storage.soundfonts_dir(project_id) / f"{soundfont_id}.{ext}").unlink(missing_ok=True)
