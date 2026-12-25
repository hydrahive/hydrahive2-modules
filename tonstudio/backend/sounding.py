"""Was von einer MIDI-Spur erklingt, und an welcher Stelle im Song. Richtschnur ist das Frontend (core/place.ts, core/bars.ts,
core/time.ts), tests/sounding_cases.json hält beide gleich. Nur lesen und rechnen.

Wahrscheinlichkeit, Wirbel und Swing werden nicht ausgerechnet, sondern an der Note genannt.
"""
from __future__ import annotations

import math
from bisect import bisect_left, bisect_right
from dataclasses import dataclass, field

PPQ = 480
# So viele Durchläufe und Noten rechnet eine Anfrage höchstens. Ein Block darf eine Milliarde Ticks lang sein und sein
# Pattern einen einzigen.
MAX_WORK = 300_000
# Darunter lässt sich nicht mehr rechnen. Der Server nimmt jedes Tempo über 0 an, auch 1e-310.
MIN_BPM = 1e-3


class TooMuch(RuntimeError):
    """In diesem Bereich klingt mehr, als sich in einer Anfrage ausrechnen lässt."""


class Bars:
    """Takte zählen. Ein Taktwechsel beginnt immer einen neuen Takt, auch wenn der alte dadurch kürzer ausfällt."""
    def __init__(self, signature_map: list[dict]) -> None:
        self._rows: list[tuple[int, int, int, int]] = []          # Anfang, erster Takt, Taktlänge, Schlaglänge
        bar = 1
        for i, point in enumerate(signature_map or [{"tick": 0, "num": 4, "den": 4}]):
            start = point["tick"] if i else 0
            if self._rows:
                before = self._rows[-1]
                bar += math.ceil((start - before[0]) / before[2])
            beat = PPQ * 4 // point["den"]
            self._rows.append((start, bar, point["num"] * beat, beat))
        self._starts = [r[0] for r in self._rows]
        self._bars = [r[1] for r in self._rows]

    def at(self, tick: int) -> tuple[int, int, int]:
        """Takt und Schlag ab 1, Tick ab 0"""
        start, first, length, beat = self._rows[max(0, bisect_right(self._starts, tick) - 1)]
        index, inside = divmod(max(0, tick) - start, length)
        return first + index, inside // beat + 1, inside % beat

    def text(self, tick: int) -> str:
        return ".".join(map(str, self.at(tick)))

    def start(self, bar: int) -> int:
        """Taktstrich, an dem dieser Takt beginnt"""
        i = max(0, bisect_right(self._bars, bar) - 1)
        start, first, length, _ = self._rows[i]
        tick = start + (max(1, bar) - first) * length
        return min(tick, self._starts[i + 1]) if i + 1 < len(self._rows) else tick

    def _size(self, bar: int) -> int:
        """Länge eines Schlags in diesem Takt"""
        return self._rows[max(0, bisect_right(self._bars, bar) - 1)][3]

    def meter(self, bar: int) -> tuple[int, int]:
        """Schläge dieses Takts und ihre Länge in Ticks. Vor einem Taktwechsel kann der letzte Schlag kürzer sein."""
        return math.ceil((self.start(bar + 1) - self.start(bar)) / self._size(bar)), self._size(bar)

    def tick(self, bar: int, beat: int, inside: int) -> int | None:
        """Gegenstück zu ``at``. ``None``: Diese Stelle gibt es in dem Takt nicht."""
        size = self._size(bar)
        at = self.start(bar) + (beat - 1) * size + inside
        return at if bar >= 1 and beat >= 1 and 0 <= inside < size and at < self.start(bar + 1) else None

    def count(self, end: int) -> int:
        """Takte bis zum Songende, 0 beim leeren Song"""
        return self.at(end - 1)[0] if end > 0 else 0


class Clock:
    """Ticks und Sekunden über Tempowechsel und Rampen hinweg"""
    def __init__(self, tempo_map: list[dict]) -> None:
        points = [{**p, "bpm": max(p["bpm"], MIN_BPM)} for p in tempo_map] or [{"tick": 0, "bpm": 120.0}]
        points[0]["tick"] = 0
        self._rows: list[tuple[int, float, float, float]] = []          # Tick, Sekunden, Sekunden je Tick, Steigung
        for i, p in enumerate(points):
            after = points[i + 1] if p.get("ramp") and i + 1 < len(points) else None
            slope = (after["bpm"] - p["bpm"]) / p["bpm"] / (after["tick"] - p["tick"]) if after else 0.0
            seconds = self.seconds(p["tick"]) if self._rows else 0.0
            self._rows.append((p["tick"], seconds, 60 / (p["bpm"] * PPQ), slope))

    def _row(self, column: int, value: float) -> tuple[int, float, float, float]:
        return self._rows[max(0, bisect_right(self._rows, value, key=lambda r: r[column]) - 1)]

    def seconds(self, tick: float) -> float:
        start, seconds, rate, slope = self._row(0, tick)
        x, u = tick - start, slope * (tick - start)
        return seconds + (x * rate if u == 0 else x * rate * math.log1p(u) / u)

    def ticks(self, seconds: float) -> float:
        start, begin, rate, slope = self._row(1, seconds)
        x = (seconds - begin) / rate
        return start + (x if slope * x == 0 else x * math.expm1(slope * x) / (slope * x))


def clip_end(clip: dict) -> float:
    """Sekunden"""
    return clip["t_start"] + (clip["src_end"] - clip["src_start"]) / (clip.get("tempo") or 1)


def song_end(song: dict) -> int:
    """Ende des letzten Blocks oder Clips in Ticks"""
    clock, end = Clock(song["tempo_map"]), 0
    for t in song["tracks"]:
        if t["kind"] == "midi":
            end = max([end, *(p["tick_start"] + p["length"] for p in t["parts"])])
        else:
            end = max([end, *(math.ceil(clock.ticks(clip_end(c))) for c in t["clips"])])
    return end


def play_end(song: dict) -> int:
    """So weit reicht die Wiedergabe: auch bis zum Ende einer Kurve, die nach dem letzten Block noch ausblendet (studio/facts.ts)"""
    end = song_end(song)
    for owner in [*song["tracks"], *(song.get("groups") or []), song["master"]] if end else []:
        for curve in owner.get("automation") or []:
            points = curve["points"] if curve["on"] else []
            i = len(points) - 1
            while i > 0 and points[i]["value"] == points[i - 1]["value"]:
                i -= 1
            if i > 0:
                end = max(end, points[i]["tick"])
    return end


def _switched(song: dict, name: str) -> list[bool]:
    """Je Spur, ob ``mute`` oder ``solo`` an ihr oder ihrer Gruppe an ist"""
    groups = {g["id"]: g for g in song.get("groups") or []}
    return [t[name] or groups.get(t.get("group"), {}).get(name, False) for t in song["tracks"]]


def silent_by_solo(song: dict) -> list[dict]:
    """Spuren, die nur schweigen, weil andere auf Solo stehen"""
    solo = _switched(song, "solo")
    return [t for t, muted, own in zip(song["tracks"], _switched(song, "mute"), solo) if any(solo) and not muted and not own]


def why_silent(song: dict, track: dict) -> str:
    """Warum eine Spur im Song nicht zu hören ist, leer: Sie klingt (frontend/engine/strip.ts, ``audibleIds``)."""
    if any(on and t is track for t, on in zip(song["tracks"], _switched(song, "mute"))):
        return "Die Spur selbst ist stumm geschaltet." if track["mute"] else "Die Gruppe der Spur ist stumm geschaltet."
    if any(t is track for t in silent_by_solo(song)):
        return "Die Spur ist gerade nicht zu hören, weil andere Spuren auf Solo stehen."
    return ""


def silent_rows(pattern: dict) -> set[int]:
    """Tonhöhen im Pattern, die durch Stumm oder Solo ihrer Zeile schweigen"""
    rows = (pattern.get("grid") or {}).get("rows") or {}
    solo = {int(p) for p, r in rows.items() if r.get("solo")}
    muted = {int(p) for p, r in rows.items() if r.get("mute")}
    return muted | (set(range(128)) - solo if solo else set())


@dataclass(order=True)
class Sounding:
    start: int
    pitch: int                      # klingend, mit dem Transponieren der Spur
    end: int
    velocity: int
    written: int                    # wie im Pattern
    chance: float = 1.0
    strokes: int = 1
    swing: float = 0.0


@dataclass
class Placed:
    notes: list[Sounding] = field(default_factory=list)
    muted_blocks: int = 0
    silent_rows: int = 0            # Noten in stummen Zeilen
    out_of_range: int = 0           # durch das Transponieren außerhalb von 0 bis 127


def place(patterns: dict, track: dict, lo: int, hi: int) -> Placed:
    """Noten, die ab ``lo`` und vor ``hi`` beginnen, nach Zeit und Tonhöhe. ``TooMuch``, wenn es zu viele sind."""
    out, work, known = Placed(), 0, {}
    pads = track.get("pads") or {}
    for part in track["parts"]:
        pattern, first, last = patterns.get(part["pattern_id"]), part["tick_start"], part["tick_start"] + part["length"]
        if not pattern or pattern["length"] < 1 or last <= lo or first >= hi:
            continue
        if part["mute"]:
            out.muted_blocks += 1
            continue
        if part["pattern_id"] not in known:
            notes = sorted((n for n in pattern["notes"] if n[0] < pattern["length"]), key=lambda n: n[0])
            shifts = [n[4].get("s") or 0 for n in notes if len(n) > 4] or [0]
            known[part["pattern_id"]] = (notes, [n[0] for n in notes], min(0, *shifts, 0), max(0, *shifts, 0),
                                         silent_rows(pattern))
        notes, ticks, back, ahead, silent = known[part["pattern_id"]]
        # Verschobene Noten bleiben im Block: Am Rand des Blocks sammelt sich, was darüber hinaus wollte.
        begin = first if lo <= first else max(first, lo - ahead)
        stop = last if hi >= last else min(last, hi - back)
        length, origin, grid = pattern["length"], first - part["offset"] % pattern["length"], pattern.get("grid") or {}
        for turn in range((begin - origin) // length, (stop - 1 - origin) // length + 1):
            base = origin + turn * length
            i, j = bisect_left(ticks, begin - base), bisect_left(ticks, stop - base)
            work += 1 + j - i
            if work > MAX_WORK:
                raise TooMuch
            for note in notes[i:j]:
                extra = note[4] if len(note) > 4 else {}
                start = max(first, min(base + note[0] + (extra.get("s") or 0), last - 1))
                if not lo <= start < hi:
                    continue
                pitch = note[2] + track["transpose"]
                if note[2] in silent:
                    out.silent_rows += 1
                elif not 0 <= pitch <= 127 and str(note[2]) not in pads:
                    out.out_of_range += 1
                else:
                    row = (grid.get("rows") or {}).get(str(note[2])) or {}
                    swing = row["swing"] if row.get("swing") is not None else grid.get("swing") or 0
                    chance = extra["p"] if extra.get("p") is not None else 1.0
                    out.notes.append(Sounding(
                        start, pitch, min(start + note[1], last), min(127, max(1, note[3] + track["velocity_offset"])),
                        note[2], chance, max(1, min(extra.get("r") or 1, note[1])), swing))
    out.notes.sort()
    return out
