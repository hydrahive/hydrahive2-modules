"""Alte Songs auf das aktuelle Format heben (SPEC-STUDIO.md §4). Reine Funktion, schreibt nichts.

v1 → v2: Abschnitte wandern von Sekunden auf Ticks, Tempo- und Taktkarte entstehen aus ``bpm`` und
``time_signature``, alle Spuren sind Audiospuren. Clips bleiben, wie sie sind (weiter in Sekunden).
"""
from __future__ import annotations

import math

from .song_model import DEFAULT_BPM, FORMAT_VERSION
from .song_model_automation import without_foreign
from .song_model_base import MAX_TICK
from .song_model_midi import PPQ

_DENOMINATORS = (1, 2, 4, 8, 16, 32, 64)
_MAX_ID = 64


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


def _unique_ids(tracks: list[dict]) -> list[dict]:
    """v1 prüfte doppelte Spur-IDs nicht, v2 lehnt sie ab. Die erste Spur behält ihre ID, weitere bekommen „-2“, „-3“ …
    In v1 verweist nichts auf Spuren, es muss also nichts mitwandern."""
    taken, seen, out = {t.get("id") for t in tracks}, set(), []
    for t in tracks:
        old = new = t.get("id")
        n = 2
        while isinstance(old, str) and new in (seen if new == old else taken):
            suffix = f"-{n}"
            new, n = old[:_MAX_ID - len(suffix)] + suffix, n + 1
        taken.add(new)
        seen.add(new)
        out.append(t if new == old else {**t, "id": new})
    return out


def _known_automation(song: dict) -> dict:
    """Ohne Einträge aus der Zeit, als ``automation`` noch keine Form hatte. Hat der Song keine, kommt er unverändert zurück."""
    tracks = song.get("tracks")
    if not isinstance(tracks, list):
        return song
    clean = [{**t, "automation": kept} if isinstance(t, dict) and (kept := without_foreign(t.get("automation"))) is not t.get("automation")
             else t for t in tracks]
    return song if all(a is b for a, b in zip(clean, tracks)) else {**song, "tracks": clean}


def upgrade(song: dict) -> dict:
    """v1 → v2, dazu die Automation. Sonst kommt ein v2-Song unverändert zurück. Das Format selbst prüft songs._load."""
    return _known_automation(song if song.get("format_version") != 1 else _from_v1(song))


def _from_v1(song: dict) -> dict:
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
                   for t in _unique_ids(song.get("tracks") or [])],
    }
