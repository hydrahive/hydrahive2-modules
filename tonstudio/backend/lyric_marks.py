"""Marken im Liedtext wie [Verse 1], jede allein in ihrer Zeile. Erkannt werden sie genau wie im Studio (``splitLyrics`` in
frontend/core/lyrics.ts). Beide prüfen dieselben Beispiele: tests/lyric_marks.json."""
from __future__ import annotations

import re
import unicodedata

MAX_MARK = 80          # Länge von ``Section.lyrics_section`` in song_model.py
# Leerraum, wie JavaScript ihn versteht. Python zählt U+FEFF nicht dazu.
_SPACE = "\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
_MARKER = re.compile(rf"[{_SPACE}]*\[([^\[\]]+)\][{_SPACE}]*")
_GAPS = re.compile(f"[{_SPACE}]+")
_EDGES = re.compile(rf"\A[{_SPACE}]+|(?<![{_SPACE}])[{_SPACE}]+\Z")


def _plain(name: str) -> str:
    """Schreibweise zum Vergleichen: „Verse  1“ und „verse 1“ sind dieselbe Marke."""
    return _GAPS.sub(" ", unicodedata.normalize("NFC", name)).strip(" ").lower()


def marks(text: str) -> dict[str, str]:
    """Marke, auf die ``Section.lyrics_section`` zeigt → Name, der Reihe nach. Gleiche bekommen ab der zweiten eine Nummer."""
    out: dict[str, str] = {}
    last: dict[str, int] = {}          # Zuletzt vergebene Nummer: Von vorn gezählt dauerten tausende gleiche Marken Minuten.
    for line in text.split("\n"):
        found = _MARKER.fullmatch(line)
        name = _EDGES.sub("", found[1]) if found else ""
        if not name:
            continue
        plain = _plain(name)
        mark, number, stem = plain[:MAX_MARK], 1, plain[:MAX_MARK - 6]
        if mark in out:
            number = last.get(stem, 1)
            while mark in out:
                number += 1
                mark = f"{stem} #{number}"
            last[stem] = number
        out[mark] = f"{name} #{number}" if number > 1 else name
    return out
