"""Wo Exporte liegen, als geöffnete Ordner. Eine Verknüpfung auf dem Weg dorthin zählt wie „nicht da“ (siehe nofollow.py).

Die Ordner schließen sich, sobald sie niemand mehr hält."""
from __future__ import annotations

import json
from collections.abc import Iterator
from typing import NamedTuple

from pydantic import BaseModel

from . import storage
from .nofollow import Folder

UNFINISHED = "unfinished"
_MAX_JSON = 64 * 1024


class Place(NamedTuple):
    song_id: str
    shelf: Folder           # exports/ des Songs
    parent: Folder          # darin liegt der Export: exports/ oder exports/unfinished/
    folder: Folder          # der Export selbst


def base(project_id: str, *, trash: bool = False) -> Folder:
    """Ordner aller Songs. ``FileNotFoundError``, wenn der Weg dorthin eine Verknüpfung ist."""
    (storage.trash_dir if trash else storage.songs_dir)(project_id)          # legt ihn an
    with Folder.at(storage.workspace_root(project_id).resolve()) as root:
        return root.sub("tonstudio", "trash" if trash else "songs")


def walk(project_id: str, *, unfinished: bool, trash: bool = False, only: str = "") -> Iterator[Place]:
    """Alle Exporte des Projekts oder nur der mit der Kennung ``only``"""
    try:
        songs = base(project_id, trash=trash)
    except FileNotFoundError:
        return
    for song_id in filter(storage.is_valid_id, songs.names()):
        try:
            shelf = songs.sub(song_id, "exports")
            parent = shelf.sub(UNFINISHED if unfinished else ".")
        except FileNotFoundError:
            continue
        for name in [only] if only else parent.names():
            try:
                folder = parent.sub(name) if storage.is_valid_id(name) else None
            except FileNotFoundError:
                continue
            if folder:
                yield Place(song_id, shelf, parent, folder)


def find(project_id: str, export_id: str, *, unfinished: bool) -> Place | None:
    return next(walk(project_id, unfinished=unfinished, only=export_id), None) if storage.is_valid_id(export_id) else None


def read[T: BaseModel](folder: Folder, name: str, model: type[T], limit: int = _MAX_JSON) -> T | None:
    try:
        with folder.file(name) as f:
            return model.model_validate(json.loads(f.read(limit)))
    except (OSError, ValueError):                   # ValidationError ist auch ein ValueError
        return None
