"""Ältere Stände eines Songs: auflisten, benennen, ausdünnen (SPEC-STUDIO.md §4).

    <song>/versions/<n>.json      Stand n, unverändert so, wie er gespeichert war
    <song>/versions/labels.json   {"<n>": "Name"} – auch der aktuelle Stand darf schon einen Namen haben

Automatisches Speichern erzeugt viele Stände. Behalten werden die letzten 50, je UTC-Tag der jüngste, jeder benannte
und jeder v1-Stand. Im Zweifel (Datei oder Namensliste unlesbar) wird nichts gelöscht.
"""
from __future__ import annotations

import json
import logging
import re
from pathlib import Path

from . import storage
from .song_model import SongFormatError

logger = logging.getLogger(__name__)

KEEP_LAST = 50

# So beginnt jede Song-Datei. Der Kopf reicht zum Auflisten und Ausdünnen, sonst müsste jedes Speichern alle
# alten Stände (je bis zu einigen MB Noten) ganz lesen.
_HEAD = re.compile(r'\s*\{\s*"format":\s*"[^"]*",\s*"format_version":\s*(\d+),\s*"id":\s*"[^"]*",\s*"version":\s*\d+,'
                   r'\s*"created_at":\s*"[^"]*",\s*"updated_at":\s*"([^"]*)"')


def _file(song_dir: Path, n: int) -> Path:
    return song_dir / "versions" / f"{int(n)}.json"


def numbers(song_dir: Path) -> list[int]:
    return sorted(int(f.stem) for f in (song_dir / "versions").glob("*.json") if re.fullmatch(r"[0-9]+", f.stem))


def read(song_dir: Path, n: int) -> dict | None:
    f = _file(song_dir, n)
    try:
        data = json.loads(storage.read_own(f).decode())
    except FileNotFoundError:
        return None
    except ValueError as e:
        raise SongFormatError(f"Version {n} ist nicht lesbar") from e
    if not isinstance(data, dict):
        raise SongFormatError(f"Version {n} ist nicht lesbar")
    return data


def _head(song_dir: Path, n: int) -> tuple[int, str] | None:
    """(format_version, updated_at) eines Stands, ``None`` wenn nicht lesbar."""
    try:
        with storage.open_own(_file(song_dir, n)) as fh:
            m = _HEAD.match(fh.read(2048).decode(errors="replace"))
        if m:
            return int(m[1]), m[2]
        data = read(song_dir, n) or {}
        return int(data["format_version"]), str(data["updated_at"])
    except (OSError, KeyError, TypeError, ValueError):
        return None


def labels(song_dir: Path) -> dict[str, str]:
    f = song_dir / "versions" / "labels.json"
    try:
        data = json.loads(storage.read_own(f).decode())
    except FileNotFoundError:
        return {}
    except ValueError as e:
        raise SongFormatError("Die Liste der Versionsnamen ist nicht lesbar") from e
    if not isinstance(data, dict):
        raise SongFormatError("Die Liste der Versionsnamen ist nicht lesbar")
    return data


def set_label(song_dir: Path, n: int, name: str) -> None:
    """Stand benennen; leerer Name entfernt ihn. Ob es den Stand gibt, prüft der Aufrufer."""
    names = {k: v for k, v in labels(song_dir).items() if k != str(int(n))}
    if name.strip():
        names[str(int(n))] = name.strip()
    storage.write_json(song_dir / "versions" / "labels.json", names)


def listing(song_dir: Path, current: dict) -> list[dict]:
    """Alle Stände, neueste zuerst, der aktuelle vorneweg."""
    try:
        names = labels(song_dir)
    except SongFormatError:
        names = {}
    rows = [(int(current["version"]), True, (current["format_version"], current["updated_at"]))]
    rows += [(n, False, _head(song_dir, n)) for n in reversed(numbers(song_dir)) if n != rows[0][0]]
    return [{"version": n, "current": is_current, "label": names.get(str(n), ""),
             "format_version": head[0], "updated_at": head[1]} for n, is_current, head in rows if head]


def _doomed(song_dir: Path) -> list[int]:
    found = numbers(song_dir)
    old = found[:-KEEP_LAST]
    if not old:
        return []
    names = labels(song_dir)
    heads = {n: _head(song_dir, n) for n in found[:len(old) + 1]}     # +1: der Nachbar entscheidet über den Tag
    out, later_days = [], set()
    for n in reversed(heads):
        head = heads[n]
        day = head[1][:10] if head else None
        if n in old and head and head[0] != 1 and str(n) not in names and day in later_days:
            out.append(n)
        if day:
            later_days.add(day)
    return out


def prune(song_dir: Path) -> None:
    """Alte Stände nach der Regel oben löschen. Ein Fehler hier darf das Speichern nie scheitern lassen."""
    try:
        for n in _doomed(song_dir):
            _file(song_dir, n).unlink(missing_ok=True)
    except (OSError, SongFormatError):
        logger.warning("Tonstudio: Versionen in %s nicht ausgedünnt", song_dir, exc_info=True)
