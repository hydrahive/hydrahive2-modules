"""Klingende Noten rechnen: dieselben Fälle wie frontend/core/sounding.test.ts, dazu Bereiche und Grenzen."""
from __future__ import annotations

import json
import time
from pathlib import Path

import pytest

from backend.sounding import Bars, Clock, TooMuch, place

CASES = json.loads((Path(__file__).parent / "sounding_cases.json").read_text())
FOREVER = 10**9


def _rows(case: dict, lo: int = 0, hi: int = FOREVER) -> list[list[int]]:
    bars = Bars(case["signature_map"])
    found = place(case["patterns"], {"pads": {}, **case["track"]}, lo, hi).notes
    return sorted([n.start, n.end, n.pitch, n.velocity, n.written, *bars.at(n.start)] for n in found)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_same_notes_bars_and_times_as_the_frontend(case):
    assert _rows(case) == sorted(case["notes"])
    bars, clock = Bars(case["signature_map"]), Clock(case["tempo_map"])
    assert [bars.start(b) for b in (1, 2, 3, 5, 9, 17)] == case["bars"]
    assert [round(clock.seconds(t), 6) for t in (0, 700, 1920, 5000, 12_345)] == pytest.approx(case["seconds"], abs=2e-6)
    assert [clock.ticks(clock.seconds(t)) for t in (0, 700, 5000)] == pytest.approx([0, 700, 5000])


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_ranges_together_give_exactly_the_whole(case):
    """Auch Noten, die eine Verschiebung über die Grenze des Bereichs trägt, stehen in genau einem."""
    edges = [0, 333, 960, 1920, 2400, 5000, 7777, 12_000, FOREVER]
    assert sorted(r for lo, hi in zip(edges, edges[1:]) for r in _rows(case, lo, hi)) == sorted(case["notes"])


def _track(**more) -> dict:
    return {"parts": [{"id": "b", "pattern_id": "p", "tick_start": 0, "length": 1920, "offset": 0, "mute": False}],
            "transpose": 0, "velocity_offset": 0, **more}


def test_chance_strokes_and_swing_are_named_not_rolled():
    notes = [[0, 100, 36, 90, {"p": 0.5}], [480, 100, 38, 90, {"r": 4}], [960, 2, 38, 90, {"r": 4}]]
    pattern = {"length": 1920, "notes": notes, "grid": {"steps": 16, "swing": 0.25, "rows": {"36": {"swing": 0}}}}
    found = place({"p": pattern}, _track(), 0, 1920).notes
    assert [(n.start, n.chance, n.strokes, n.swing) for n in found] == [(0, 0.5, 1, 0), (480, 1, 4, 0.25), (960, 1, 2, 0.25)]


def test_silent_notes_are_counted():
    pattern = {"length": 1920, "notes": [[0, 9, 36, 90], [0, 9, 38, 90], [0, 9, 120, 90]], "grid": {"steps": 16, "swing": 0, "rows": {"38": {"mute": True}}}}
    found = place({"p": pattern}, _track(transpose=10), 0, 1920)
    assert ([n.pitch for n in found.notes], found.silent_rows, found.out_of_range) == ([46], 1, 1)
    muted = _track()
    muted["parts"][0]["mute"] = True
    assert (place({"p": pattern}, muted, 0, 1920).muted_blocks, place({}, _track(), 0, 9).notes) == (1, [])


def test_endless_repeats_stop_quickly_and_far_ranges_stay_cheap():
    pattern = {"length": 1, "notes": [[0, 1, 36, 90]], "grid": {"steps": 1, "swing": 0}}
    track, start = _track(), time.monotonic()
    track["parts"][0]["length"] = FOREVER
    with pytest.raises(TooMuch):
        place({"p": pattern}, track, 0, FOREVER)
    assert len(place({"p": pattern}, track, 900_000_000, 900_000_100).notes) == 100
    assert time.monotonic() - start < 2
