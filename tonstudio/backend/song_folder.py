"""Ordner eines Songs öffnen, für alles, was neben ``song.json`` liegt (Liedtext, Vorschläge)."""
from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager

from . import storage
from .nofollow import Folder
from .songs import LOCK


@contextmanager
def opened(project_id: str, song_id: str) -> Iterator[Folder | None]:
    """``None``, wenn es den Song nicht gibt oder er im Papierkorb liegt. Die Sperre teilt er sich mit dem Papierkorb, sonst
    landete etwas in einem Ordner, der gerade verschoben wird. ``Untrusted`` aus dem Block geht an den Aufrufer."""
    with LOCK:
        folder = None
        if storage.is_valid_id(song_id):
            try:
                with Folder.at(storage.workspace_root(project_id).resolve()) as root:
                    folder = root.sub("tonstudio", "songs", song_id)
            except FileNotFoundError:          # auch ``Untrusted``: So hält es das Lesen eines Songs ebenfalls.
                pass
        if folder is None:
            yield None
            return
        with folder:
            yield folder if folder.size("song.json") is not None else None
