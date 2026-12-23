"""Alte Songs auf das aktuelle Format heben (SPEC-STUDIO.md §4). Reine Funktion, schreibt nichts.

v1 → v2: Abschnitte wandern von Sekunden auf Ticks, Tempo- und Taktkarte entstehen aus ``bpm`` und
``time_signature``, alle Spuren sind Audiospuren. Clips bleiben, wie sie sind (weiter in Sekunden).
"""
from __future__ import annotations

import math

from .song_model import DEFAULT_BPM, FORMAT_VERSION
from .song_model_midi import MAX_TICK, PPQ

_DENOMINATORS = (1, 2, 4, 8, 16, 32, 64)


def _ticks(seconds: float, bpm: float) -> int:
    ticks = seconds * bpm / 60 * PPQ
    return min(round(ticks), MAX_TICK) if math.isfinite(ticks) else MAX_TICK


def _section(section: dict, bpm: float) -> dict:
    rest = {k: v for k, v in section.items() if k not in ("t_start", "t_end")}
    start = min(_ticks(section.get("t_start") or 0.0, bpm), MAX_TICK - 1)
    # v1 prüfte nicht, ob das Ende nach dem Anfang liegt. Solche Abschnitte bleiben als kürzester erhalten.
    return {**rest, "tick_start": start, "tick_end": max(_ticks(section.get("t_end") or 0.0, bpm), start + 1)}


def _signature(value: str | None) -> tuple[int, int]:
    """v1 ließ jede Zahl zu („4/5“). Was es als Takt nicht gibt, wird 4/4."""
    num, _, den = (value or "4/4").partition("/")
    pair = (int(num), int(den))
    return pair if pair[0] >= 1 and pair[1] in _DENOMINATORS else (4, 4)


def upgrade(song: dict) -> dict:
    """v1 → v2. Ein v2-Song kommt unverändert zurück. Das Format selbst prüft songs._load."""
    if song.get("format_version") != 1:
        return song
    bpm = song.get("bpm") or DEFAULT_BPM
    num, den = _signature(song.get("time_signature"))
    return {
        **song,
        "format_version": FORMAT_VERSION,
        "ppq": PPQ,
        "bpm": bpm,
        "time_signature": f"{num}/{den}",
        "tempo_map": [{"tick": 0, "bpm": bpm}],
        "signature_map": [{"tick": 0, "num": num, "den": den}],
        "chords": [],
        "sections": [_section(s, bpm) for s in song.get("sections") or []],
        "patterns": {},
        "tracks": [{"color": None, "inserts": [], "sends": {}, "automation": [], **t, "kind": "audio"}
                   for t in song.get("tracks") or []],
    }
