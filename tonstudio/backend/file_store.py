"""Ablage unveränderlicher Dateien eines Projekts unter eigener ID, mit Begleitdatei.

    tonstudio/<ordner>/<id>.<endung>    unverändert wie hochgeladen
    tonstudio/<ordner>/<id>.json        Anzeigename, Größe, SHA-256, Zeit, Nutzer
"""
from __future__ import annotations

import hashlib
import json
import threading
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import BinaryIO

from . import storage
from .uploads import UploadRejected, display_name

_META = ("name", "size_bytes", "sha256", "created_at", "created_by")
_LOCK = threading.Lock()          # sonst kämen gleichzeitige Uploads gemeinsam über die Grenze


@dataclass(frozen=True)
class FileStore:
    folder: Callable[[str], Path]
    extensions: tuple[str, ...]
    max_files: int | None = None
    """Höchstens so viele Dateien je Projekt"""
    max_total: int | None = None
    """Höchstens so viele Byte je Projekt"""

    def _check_space(self, project_id: str, size: int) -> None:
        if self.max_files is None and self.max_total is None:
            return
        sizes = [p.stat().st_size for ext in self.extensions for p in self.folder(project_id).glob(f"*.{ext}")]
        if self.max_files is not None and len(sizes) >= self.max_files:
            raise UploadRejected(f"Die Ablage des Projekts ist voll (höchstens {self.max_files} Dateien)")
        if self.max_total is not None and sum(sizes) + size > self.max_total:
            raise UploadRejected(f"Die Ablage des Projekts ist voll (höchstens {self.max_total // (1024 * 1024)} MB)")

    def _path(self, project_id: str, name: str) -> Path | None:
        """``None``, wenn ein Verweis aus dem Projekt herausführt."""
        root = storage.workspace_root(project_id)
        return storage.safe_under(root, str(self.folder(project_id).relative_to(root) / name))

    def find(self, project_id: str, file_id: str) -> Path | None:
        if not storage.is_valid_id(file_id):
            return None
        paths = (self._path(project_id, f"{file_id}.{ext}") for ext in self.extensions)
        return next((p for p in paths if p and p.is_file()), None)

    def open(self, project_id: str, file_id: str) -> tuple[BinaryIO, str] | None:
        """Datei zum Ausliefern und ihr Name"""
        path = self.find(project_id, file_id)
        try:
            return (storage.open_inside(project_id, storage.rel_to_workspace(project_id, path)), path.name) if path else None
        except FileNotFoundError:
            return None

    def describe(self, project_id: str, file_id: str) -> dict | None:
        meta = self._path(project_id, f"{file_id}.json")
        if meta is None or self.find(project_id, file_id) is None:
            return None
        try:
            data = json.loads(storage.read_own(self.folder(project_id) / f"{file_id}.json").decode())
            return {"id": file_id, **{k: data[k] for k in _META}}
        except (OSError, ValueError, KeyError, TypeError):
            return None

    def listing(self, project_id: str) -> list[dict]:
        """Neueste zuerst. Dateien ohne lesbare Begleitdatei fehlen."""
        ids = {p.stem for p in self.folder(project_id).glob("*.json") if storage.is_valid_id(p.stem)}
        found = [d for d in (self.describe(project_id, i) for i in ids) if d]
        return sorted(found, key=lambda d: (str(d["created_at"]), d["id"]), reverse=True)

    def add(self, project_id: str, ext: str, filename: str, source: BinaryIO, *, user: str) -> dict:
        """Speichert den schon geprüften Inhalt. Bei einem Fehler bleibt nichts liegen."""
        with _LOCK:
            self._check_space(project_id, source.seek(0, 2))
            return self._write(project_id, ext, filename, source, user)

    def _write(self, project_id: str, ext: str, filename: str, source: BinaryIO, user: str) -> dict:
        file_id = storage.new_id()
        target, tmp, meta = (self._path(project_id, f"{file_id}.{e}") for e in (ext, "upload", "json"))
        if not target or not tmp or not meta:
            raise UploadRejected("Der Ablage-Ordner führt aus dem Projekt heraus")
        digest, size = hashlib.sha256(), 0
        source.seek(0)
        try:
            with tmp.open("wb") as out:
                while chunk := source.read(1024 * 1024):
                    digest.update(chunk)
                    size += len(chunk)
                    out.write(chunk)
            storage.write_json(meta, {
                "name": display_name(filename), "size_bytes": size, "sha256": digest.hexdigest(),
                "created_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "created_by": user})
            tmp.replace(target)
        except BaseException:
            tmp.unlink(missing_ok=True)
            meta.unlink(missing_ok=True)
            raise
        return self.describe(project_id, file_id) or {}

    def remove(self, project_id: str, file_id: str) -> None:
        for ext in (*self.extensions, "json"):
            (self.folder(project_id) / f"{file_id}.{ext}").unlink(missing_ok=True)
