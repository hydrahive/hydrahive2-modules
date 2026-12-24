"""Eigene Regeln des Logical-Editors, je Projekt in ``tonstudio/rules.json``: ``{"version": n, "rules": […]}``.

Gelesen und geschrieben wird über geöffnete Ordner (nofollow.py). Ist die Datei eine Verknüpfung oder kaputt, bleibt sie
liegen: ``RulesUnreadable``. Sonst ersetzte das nächste Speichern Regeln, die sich vielleicht noch retten lassen.
"""
from __future__ import annotations

import contextlib
import json
import os
import threading
import uuid

from . import storage
from .nofollow import Folder, Untrusted
from .rule_model import MAX_RULES_BYTES, RulesFile, RulesIn

NAME = "rules.json"
_LOCK = threading.Lock()          # Vergleichen und Schreiben gehören zusammen, wie in songs.py


class RulesUnreadable(RuntimeError):
    pass


class RulesConflict(RuntimeError):
    def __init__(self, current: int):
        super().__init__(f"Die Regeln wurden inzwischen geändert (Stand {current})")
        self.current = current


def _folder(project_id: str) -> Folder:
    with Folder.at(storage.workspace_root(project_id).resolve()) as root:
        return root.make("tonstudio")


def _read(folder: Folder) -> dict:
    try:
        with folder.file(NAME, linked=True) as f:
            raw = f.read(2 * MAX_RULES_BYTES + 1)          # die Datei darf etwas größer sein als die Anfrage, nicht beliebig
    except Untrusted as e:
        raise RulesUnreadable from e
    except FileNotFoundError:
        return {"version": 0, "rules": []}
    if len(raw) > 2 * MAX_RULES_BYTES:
        raise RulesUnreadable
    try:
        return RulesFile.model_validate(json.loads(raw)).model_dump(exclude_unset=True)
    except (ValueError, RecursionError) as e:          # ValidationError ist ein ValueError
        raise RulesUnreadable from e


def _write(folder: Folder, data: dict) -> None:
    tmp = f"{uuid.uuid4().hex}.tmp"
    try:
        folder.write(tmp, json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode())
        os.replace(tmp, NAME, src_dir_fd=folder.fd, dst_dir_fd=folder.fd)
    except BaseException:
        with contextlib.suppress(FileNotFoundError):
            folder.remove(tmp)
        raise


def get(project_id: str) -> dict:
    try:
        with _folder(project_id) as folder:
            return _read(folder)
    except Untrusted as e:
        raise RulesUnreadable from e


def save(project_id: str, body: dict) -> dict:
    """Ersetzt alle Regeln. ``ValidationError``, ``RulesConflict`` oder ``RulesUnreadable``: Dann bleibt alles, wie es war."""
    order = RulesIn.model_validate(body)
    try:
        with _LOCK, _folder(project_id) as folder:
            current = _read(folder)
            if order.expected_version != current["version"]:
                raise RulesConflict(current["version"])
            rules = order.model_dump(exclude_unset=True)["rules"]
            if rules == current["rules"]:
                return current
            data = {"version": current["version"] + 1, "rules": rules}
            _write(folder, data)
            return data
    except Untrusted as e:
        raise RulesUnreadable from e
