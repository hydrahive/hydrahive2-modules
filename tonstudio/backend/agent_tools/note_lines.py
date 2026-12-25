"""Noten aus Textzeilen lesen, in der Schreibweise von tonstudio_notes: ``Takt.Schlag.Tick Klang [Nummer] Länge Anschlag``.

Fehler nennen die Zeile und was erwartet wird, aber nie den Inhalt: Der könnte aus einer fremden Datei abgeschrieben sein.
"""
from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field

from ..song_model_base import MAX_TICK
from ..sounding import Bars
from .names import DRUMS, FIRST_DRUM
from .scope import Refused

MAX_ERRORS = 5
MAX_LINE = 200          # Zeichen, eine gewöhnliche Zeile hat rund 30
FORM = "Eine Note je Zeile: Takt.Schlag.Tick Klang Länge Anschlag, zum Beispiel 1.1.0 E2 480 96 oder 1.2.0 Snare 120 100."
_POSITION = re.compile(r"([0-9]{1,8})\.([0-9]{1,3})(?:\.([0-9]{1,6}))?")
_NUMBER = re.compile(r"[0-9]{1,10}")
_TONE = re.compile(r"([A-H])([#b♯♭]?)(-?[0-9]{1,2})", re.IGNORECASE)
_CHANCE = re.compile(r"chance ([0-9]{1,3}(?:\.[0-9]{1,9})?) ?%")
_STROKES = re.compile(r"wirbel ([1-8])")
_SWING = re.compile(r"swing [0-9.]{1,12} ?%")
_STEPS = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11, "H": 11}
_DRUMS = {name.casefold(): FIRST_DRUM + i for i, name in enumerate(DRUMS)}


class _Wrong(ValueError):
    """Was in einer Zeile nicht stimmt"""


@dataclass
class Line:
    tick: int               # Songstelle
    pitch: int              # klingend
    length: int
    velocity: int
    extra: dict = field(default_factory=dict)


@dataclass
class Lines:
    notes: list[Line] = field(default_factory=list)
    doubles: int = 0        # derselbe Klang an derselben Stelle, der längere bleibt
    swing: bool = False     # Swing-Angaben kamen vor, sie gelten nicht je Note


def _split(raw: str) -> tuple[list[str], str]:
    """Wörter der Zeile und was in eckigen Klammern dahinter steht. Ohne Suchausdruck: Der bräuchte bei langem Leerraum Minuten."""
    raw = raw.strip()
    if len(raw) > MAX_LINE:
        raise _Wrong(f"Die Zeile ist zu lang (höchstens {MAX_LINE} Zeichen). Jede Note braucht ihre eigene Zeile.")
    if not raw.endswith("]"):
        return raw.split(), ""
    head, _, flags = raw[:-1].rpartition("[")
    return head.split(), flags


def _named(text: str, drums: bool) -> int | None:
    if drums and (pitch := _DRUMS.get(text.casefold())) is not None:
        return pitch
    if not (tone := _TONE.fullmatch(text)):
        return None
    shift = {"": 0, "#": 1, "♯": 1}.get(tone[2], -1)
    return (int(tone[3]) + 1) * 12 + _STEPS[tone[1].upper()] + shift


def _sound(text: str, drums: bool) -> int:
    """Name, Nummer oder beides. „Bassdrum 2“ ist ein Name, „Bassdrum 36“ Name und Nummer."""
    if (pitch := _named(text, drums)) is not None:
        return pitch
    name, _, last = text.rpartition(" ")
    if _NUMBER.fullmatch(last):
        if not name:
            return int(last)
        if (pitch := _named(name, drums)) is not None:
            if pitch != int(last):
                raise _Wrong(f"Klang und MIDI-Nummer passen nicht zusammen, zu diesem Klang gehört {pitch}.")
            return pitch
    raise _Wrong("Klang unbekannt. Erwartet wird ein Tonname wie F#3 (C4 ist MIDI 60) oder eine MIDI-Nummer"
                 + (f" oder einer dieser Klänge: {', '.join(DRUMS[:25])}." if drums else "."))


def _extra(text: str, out: Lines) -> dict:
    extra: dict = {}
    for flag in filter(None, (f.strip().casefold() for f in text.split(","))):
        if chance := _CHANCE.fullmatch(flag):
            if float(chance[1]) > 100:
                raise _Wrong("Die Chance geht von 0 bis 100 %.")
            extra["p"] = float(chance[1]) / 100
        elif strokes := _STROKES.fullmatch(flag):
            extra["r"] = int(strokes[1])
        elif _SWING.fullmatch(flag):
            out.swing = True
        elif flag != "eigenes sample":
            raise _Wrong("In eckigen Klammern geht nur Chance 50 % oder Wirbel 4 (1 bis 8).")
    return extra


def _position(text: str, bars: Bars, first: int, count: int, relative: bool) -> int:
    if not (found := _POSITION.fullmatch(text)):
        raise _Wrong("Am Anfang muss die Stelle stehen, als Takt.Schlag.Tick, zum Beispiel 3.2.240.")
    low = 1 if relative else first
    bar, beat, tick = int(found[1]), int(found[2]), int(found[3] or 0)
    if not low <= bar < low + count:
        raise _Wrong(f"Der Takt liegt außerhalb des Vorschlags, erlaubt sind hier die Takte {low} bis {low + count - 1}.")
    bar += first - low
    if (at := bars.tick(bar, beat, tick)) is None:
        beats, size = bars.meter(bar)
        raise _Wrong(f"Diese Stelle gibt es in dem Takt nicht: Er hat {beats} Schläge zu je {size} Ticks, Ticks zählen ab 0.")
    return at


def _whole(text: str, what: str, high: int) -> int:
    if not _NUMBER.fullmatch(text) or not 1 <= int(text) <= high:
        raise _Wrong(f"{what} muss eine ganze Zahl von 1 bis {high} sein.")
    return int(text)


def parse(text: str, bars: Bars, first: int, count: int, *, relative: bool, drums: bool, most: int,
          playable: Callable[[int], bool]) -> Lines:
    """``relative``: Takte zählen ab dem Vorschlag, sein erster ist 1. ``playable``: Kann die Spur diesen Ton spielen?"""
    if "\n" not in text and "\\n" in text:          # doppelt maskierte Zeilenumbrüche
        text = text.replace("\\n", "\n")
    out, errors, there = Lines(), [], {}
    for number, raw in enumerate(text.splitlines(), 1):
        if not raw.strip():
            continue
        try:
            words, flags = _split(raw)
            if len(words) < 4:
                raise _Wrong("Hier fehlt etwas, gebraucht werden Stelle, Klang, Länge und Anschlag.")
            tick = _position(words[0], bars, first, count, relative)
            pitch = _sound(" ".join(words[1:-2]), drums)
            if not playable(pitch):
                raise _Wrong("Diesen Ton kann die Spur nicht spielen, er liegt außerhalb ihres Tonumfangs.")
            line = Line(tick, pitch, _whole(words[-2], "Die Länge in Ticks (480 = Viertel)", MAX_TICK),
                        _whole(words[-1], "Der Anschlag", 127), _extra(flags, out))
            if (same := there.get((tick, pitch))) is not None:
                out.doubles += 1
                if line.length > same.length:
                    same.__dict__.update(line.__dict__)
                continue
            there[tick, pitch] = line
            out.notes.append(line)
            if len(out.notes) > most:
                raise Refused(f"Zu viele Noten, ein Vorschlag fasst höchstens {most}. Es wurde nichts abgelegt.")
        except _Wrong as e:
            errors.append(f"Zeile {number}: {e}")
            if len(errors) == MAX_ERRORS:
                errors.append("Weitere Zeilen sind noch nicht geprüft.")
                break
    if errors:
        raise Refused("\n".join(["Es wurde nichts abgelegt, die Noten haben Fehler:", *errors, FORM]))
    if not out.notes:
        raise Refused(f"notes enthält keine Noten. {FORM}")
    out.notes.sort(key=lambda n: (n.tick, n.pitch))
    return out
