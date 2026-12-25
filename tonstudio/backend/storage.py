"""Tonstudio — Ablage im Projekt-Workspace (SPEC.md §4).

    <workspace>/tonstudio/
      songs/<song_id>/song.json, versions/<n>.json, versions/labels.json, exports/ (exports.py)
      songs/<song_id>/lyrics.md, lyrics/<n>.md    Liedtext und alle seine Versionen (lyrics.py)
      trash/<song_id>/           gelöschte Songs (wiederherstellbar)
      clips/<clip_id>.<ext>      erzeugte oder hochgeladene Quellen (unveränderlich)
      clips/<clip_id>.json       Sidecar (Herkunft, Dauer)
      soundfonts/<id>.<sf2|sf3>  eigene Klangbänke, Begleitdatei <id>.json (soundfonts.py)
      previews/<id>.mp3          Hörproben für den Chat, mit Aufnahmen darin unter recordings/previews/ (preview.py)
      recordings/<id>.flac       Aufnahmen vom Mikrofon, Begleitdatei <id>.json (recordings.py)
      scores/<id>.mid            Originale importierter MIDI-Dateien, Begleitdatei <id>.json (scores.py)
      rules.json                 eigene Regeln des Logical-Editors (rules.py)

Zugriff nur für Projektmitglieder (``user_can_access``). Jeder Pfad wird gegen den Workspace geprüft
(``safe_under``: resolve + relative_to), damit nichts aus dem Projekt herausführt. Muster wie atelier/storage.py.
"""
from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import BinaryIO

from hydrahive.projects._config_io import list_for_user
from hydrahive.projects._paths import ensure_workspace

from .nofollow import Folder, Untrusted, replace_file

_ID_RE = re.compile(r"^[a-f0-9]{32}$")
_PROJECT_ID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")

AUDIO_EXT = ("mp3", "wav", "flac", "ogg", "m4a", "aac", "opus")
MAX_UPLOAD_BYTES = 100 * 1024 * 1024          # 100 MB je Datei (SPEC §8)


def is_project_id(value: str) -> bool:
    return bool(_PROJECT_ID_RE.match(value or ""))


def user_can_access(username: str, project_id: str) -> bool:
    return any(p.get("id") == project_id for p in list_for_user(username))


def new_id() -> str:
    return uuid.uuid4().hex


def is_valid_id(value: str) -> bool:
    return bool(_ID_RE.match(value or ""))


def workspace_root(project_id: str) -> Path:
    return ensure_workspace(project_id)


def _sub(project_id: str, *parts: str) -> Path:
    d = workspace_root(project_id).joinpath("tonstudio", *parts)
    d.mkdir(parents=True, exist_ok=True)
    return d


def tonstudio_root(project_id: str) -> Path:
    return _sub(project_id)


def songs_dir(project_id: str) -> Path:
    return _sub(project_id, "songs")


def trash_dir(project_id: str) -> Path:
    return _sub(project_id, "trash")


def clips_dir(project_id: str) -> Path:
    return _sub(project_id, "clips")


def soundfonts_dir(project_id: str) -> Path:
    return _sub(project_id, "soundfonts")


def scores_dir(project_id: str) -> Path:
    return _sub(project_id, "scores")


def write_json(path: Path, data: dict) -> None:
    """In einem Schritt und ohne Einrückung: bei 100.000 Noten 2,5 statt 9 MB."""
    path.parent.mkdir(parents=True, exist_ok=True)
    replace_file(path, json.dumps(data, ensure_ascii=False).encode())


def safe_under(root: Path, rel: str) -> Path | None:
    """``rel`` unterhalb von ``root`` auflösen. None bei absolutem Pfad oder Ausbruch."""
    if not rel or rel.startswith("/") or "\x00" in rel:
        return None
    try:
        candidate = (root / rel).resolve()          # nicht speicherbare Zeichen sind auch ein ValueError
        candidate.relative_to(root.resolve())
    except ValueError:
        return None
    return candidate


RECORDINGS = ("tonstudio", "recordings")


def is_recording(source_rel: str) -> bool:
    """Stammt die Datei vom Mikrofon? Das sagt allein ihr Ordner, eine Begleitdatei ließe sich ändern. Umwege wie
    ``clips/../recordings/`` zählen mit. Dieselbe Regel steht in frontend/core/recording.ts, tests/recording_paths.json prüft beide."""
    parts: list[str] = []
    for part in source_rel.lower().split("/"):
        if part == "..":
            del parts[-1:]
        elif part not in ("", "."):
            parts.append(part)
    return len(parts) > 2 and tuple(parts[:2]) == RECORDINGS


def leads_to_recording(project_id: str, source_rel: str) -> bool:
    """Wie ``is_recording``, auch wenn der Pfad über eine Verknüpfung im Projekt dorthin führt"""
    root = workspace_root(project_id)
    path = safe_under(root, source_rel)
    return is_recording(source_rel) or (path is not None and is_recording(str(path.relative_to(root.resolve()))))


def _open(root: Path, parts: tuple[str, ...]) -> BinaryIO:
    with Folder.at(root.resolve()) as top:
        if len(parts) == 1:
            return top.file(parts[0], linked=True)
        with top.sub(*parts[:-1]) as folder:
            return folder.file(parts[-1], linked=True)


def open_inside(project_id: str, rel: str) -> BinaryIO:
    """Datei des Projekts zum Lesen, sonst ``FileNotFoundError``. Verknüpfungen innerhalb des Projekts gelten. Was erst nach
    der Prüfung zu einer wird, nicht mehr."""
    root = workspace_root(project_id)
    path = safe_under(root, rel)
    if path is None or path == root.resolve():
        raise Untrusted(rel)
    return _open(root, path.relative_to(root.resolve()).parts)


def open_own(path: Path) -> BinaryIO:
    """Datei der eigenen Ablage (``<workspace>/tonstudio/…``) zum Lesen, sonst ``FileNotFoundError``. Hier gelten gar keine
    Verknüpfungen."""
    if "tonstudio" not in path.parts:
        raise Untrusted(str(path))
    top = len(path.parts) - 1 - path.parts[::-1].index("tonstudio")
    return _open(Path(*path.parts[:top]), path.parts[top:])


def read_own(path: Path) -> bytes:
    with open_own(path) as f:
        return f.read()


def rel_to_workspace(project_id: str, path: Path) -> str:
    return str(path.resolve().relative_to(workspace_root(project_id)))


def audio_ext(filename: str) -> str | None:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    return ext if ext in AUDIO_EXT else None
