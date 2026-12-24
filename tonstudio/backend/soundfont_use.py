"""Klangbank löschen, aber nur, wenn kein Song sie mehr braucht (auch keiner im Papierkorb)."""
from __future__ import annotations

import json
from pathlib import Path

from . import songs, soundfonts, storage

_SHOWN = 10


class SoundfontInUse(RuntimeError):
    def __init__(self, titles: list[str]):
        more = f" und {len(titles) - _SHOWN} weitere" if len(titles) > _SHOWN else ""
        self.titles = ", ".join(titles[:_SHOWN]) + more
        super().__init__(self.titles)


def _title(song_dir: Path, soundfont_id: str) -> str | None:
    """Titel, wenn die ID irgendwo in der Datei steht. Bewusst ohne genaue Prüfung: im Zweifel nicht löschen."""
    f = song_dir / "song.json"
    if not storage.is_valid_id(song_dir.name):
        return None
    try:
        raw = storage.read_own(f)
    except FileNotFoundError:
        return None
    if soundfont_id.encode() not in raw:
        return None
    try:
        return f"„{json.loads(raw)['title']}“"
    except (ValueError, KeyError, TypeError):
        return f"„{song_dir.name[:8]}…“ (nicht lesbar)"


def used_by(project_id: str, soundfont_id: str) -> list[str]:
    out = []
    for base, note in ((storage.songs_dir(project_id), ""), (storage.trash_dir(project_id), " (Papierkorb)")):
        out += sorted(t + note for t in (_title(d, soundfont_id) for d in base.iterdir()) if t)
    return out


def delete(project_id: str, soundfont_id: str) -> bool:
    """``False``, wenn es die Bank nicht gibt. Unter der Song-Sperre, damit sie nicht gleichzeitig zugewiesen wird."""
    with songs.LOCK:
        if soundfonts.find(project_id, soundfont_id) is None:
            return False
        titles = used_by(project_id, soundfont_id)
        if titles:
            raise SoundfontInUse(titles)
        soundfonts.remove(project_id, soundfont_id)
        return True
