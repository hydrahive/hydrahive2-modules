"""Tonstudio — Dateiverweise eines Songs prüfen, vor dem Speichern und beim Zurückholen alter Stände."""
from __future__ import annotations

from fastapi import status
from hydrahive.api.middleware.errors import coded

from . import storage
from .song_model import check_limits


def _dicts(value: object) -> list[dict]:
    """Nur die Objekte einer Liste. Falsche Formen meldet danach die Song-Prüfung (422)."""
    return [v for v in value if isinstance(v, dict)] if isinstance(value, list) else []


# Tiefer liegt keine Datei der Bibliothek. Jede Ebene kostet beim Auflösen Zeit, bei 8.192 Pads zählt das.
MAX_SOURCE_DEPTH = 32


def check_sources(project_id: str, body: dict) -> None:
    """Jede Quelle eines Clips, Pads oder Loops muss im Projekt liegen (kein ``../``, kein absoluter Pfad), die eines Pads
    oder Loops auch eine Audio-Endung haben. Ob es die Datei gibt, zählt nicht: Sonst ließe sich ein Song nicht mehr speichern, sobald
    ein Clip gelöscht ist. Vorher zählen, sonst kosten Millionen erfundener Clips erst einmal Millionen Pfadprüfungen."""
    try:
        check_limits(body)
    except ValueError as e:
        raise coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_song", message=str(e)) from e
    root = storage.workspace_root(project_id)
    sources: dict[str, bool] = {}          # jede Quelle nur einmal prüfen, True = eines Pads oder Loops
    for t in _dicts(body.get("tracks")):
        for c in _dicts(t.get("clips")):
            sources.setdefault(str(c.get("source_rel") or ""), False)
        for field in ("pads", "slots"):        # die Plätze einer MIDI-Spur sind Texte, ``_dicts`` übergeht sie
            entries = t.get(field)
            for entry in _dicts(list(entries.values()) if isinstance(entries, dict) else None):
                sources[str(entry.get("source_rel") or "")] = True
    for rel, needs_audio in sources.items():
        if rel.count("/") >= MAX_SOURCE_DEPTH:
            raise coded(status.HTTP_422_UNPROCESSABLE_ENTITY, "invalid_song",
                        message=f"Der Pfad einer Audiodatei hat zu viele Ordner (höchstens {MAX_SOURCE_DEPTH - 1})")
        path = storage.safe_under(root, rel)
        if path is None:
            raise coded(status.HTTP_400_BAD_REQUEST, "source_outside_project")
        if needs_audio and not storage.audio_ext(path.name):
            raise coded(status.HTTP_400_BAD_REQUEST, "source_not_audio")
