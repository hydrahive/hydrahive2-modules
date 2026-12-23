"""B4: Klick und Vorzähler im echten Browser. Klick und Musik werden getrennt aufgenommen und verglichen.

Der Klangmotor beginnt Noten nur am Anfang eines Audio-Blocks (alle 2,9 ms), der Klick liegt genau auf seiner Zeit. Eine
Note darf deshalb bis zu einem Block nach dem Klick kommen. Die Anschwingzeit des Klangs selbst ist abgezogen.
"""
from __future__ import annotations

import math

import pytest
from test_engine_browser import STILL, browser, chromium, port, seite  # noqa: F401 - Fixtures

# Viertel in 4/4 bei 120 BPM, 3/4 ab der fünften, 90 BPM ab der achten
SOLL = [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 3.5 + 2 / 3, 3.5 + 4 / 3, 5.5, 5.5 + 2 / 3]
EINS = [0, 4, 7, 10]


def _messen(seite, ruf: str) -> dict:  # noqa: F811
    o = seite(path="click").evaluate(f"run.{ruf}")
    assert 0 <= o["anschwingen"] < 0.0005
    o["noten"] = [n - o["anschwingen"] for n in o.get("noten", [])]
    print(f"\n{ruf} (Anschwingen {o['anschwingen'] * 1000:.2f} ms abgezogen):", " ".join(f"{k['s'] * 1000:.1f}{'!' if _betont(k) else ''}" for k in o["klicks"]))
    return o


def _betont(k: dict) -> bool:
    """Betont ist höher und doppelt so laut. Beides muss zusammenpassen."""
    hoch = k["hz"] > 1600
    assert k["hz"] == pytest.approx(2000 if hoch else 1200, rel=0.05)
    return hoch


def _auf_den_noten(o: dict) -> None:
    abstand = [(n - k["s"]) * 1000 for k, n in zip(o["klicks"], o["noten"], strict=True)]
    print(f"Note nach dem Klick: {min(abstand):+.2f} bis {max(abstand):+.2f} ms bei {len(abstand)} Schlägen")
    assert max(map(abs, abstand)) <= 3


def test_klick_folgt_takt_und_tempowechsel(seite):  # noqa: F811
    o = _messen(seite, "wechsel()")
    _auf_den_noten(o)
    daneben = [(k["s"] - s) * 1000 for k, s in zip(o["klicks"], SOLL, strict=True)]
    print(f"Klick neben der Sollzeit: {min(daneben):+.2f} bis {max(daneben):+.2f} ms")
    assert max(map(abs, daneben)) < 1
    assert [i for i, k in enumerate(o["klicks"]) if _betont(k)] == EINS
    laut, leise = ([k["spitze"] for k in o["klicks"] if _betont(k) is b] for b in (True, False))
    print(f"Spitze betont {min(laut):.3f}, unbetont {max(leise):.3f}")
    assert min(laut) > 1.8 * max(leise)


def test_klick_noten_und_render_auf_einer_tempo_rampe(seite):  # noqa: F811
    """Von 60 auf 180 BPM über acht Viertel sind es bis zum k-ten 4·ln(1 + k/4) Sekunden, danach ein Drittel je Viertel."""
    o = _messen(seite, "rampe()")
    _auf_den_noten(o)
    soll = [4 * math.log1p(k / 4) if k <= 8 else 4 * math.log(3) + (k - 8) / 3 for k in range(12)]
    klick = [(k["s"] - s) * 1000 for k, s in zip(o["klicks"], soll, strict=True)]
    render = [(r - o["anschwingen"] - s) * 1000 for r, s in zip(o["render"], soll, strict=True)]
    print(f"Neben der Formel: Klick {min(klick):+.2f} bis {max(klick):+.2f} ms, Render {min(render):+.2f} bis {max(render):+.2f} ms")
    assert max(map(abs, klick)) < 1
    assert max(map(abs, render)) <= 3


def test_klick_im_loop_ueber_den_taktwechsel(seite):  # noqa: F811
    o = _messen(seite, "loop()")
    _auf_den_noten(o)
    assert [k["s"] for k in o["klicks"]] == pytest.approx([i / 2 for i in range(13)], abs=0.001)
    assert [_betont(k) for k in o["klicks"]] == [i % 3 == 2 for i in range(13)]


@pytest.mark.parametrize(("tick", "takte", "viertel", "eins"), [
    (0, 1, 0.5, [0]), (960, 1, 0.5, [2]), (1920, 2, 0.5, [0, 3]), (3360, 1, 2 / 3, [0]), (600, 2, 0.5, [2, 6])],
    ids=["anfang", "mitten-im-takt", "im-3-4-takt", "bei-90-bpm", "zwischen-zwei-schlaegen"])
def test_vorzaehler(seite, tick, takte, viertel, eins):  # noqa: F811
    o = _messen(seite, f"vorzaehlen({tick}, {takte})")
    schlaege = takte * (4 if tick < 1920 else 3)
    k = [x["s"] for x in o["klicks"]]
    assert len(k) == schlaege, "der Klick selbst ist aus"
    assert [b - a for a, b in zip(k, k[1:], strict=False)] == pytest.approx([viertel] * (schlaege - 1), abs=0.001)
    assert [i for i, x in enumerate(o["klicks"]) if _betont(x)] == eins
    abstand = (o["noten"][0] - k[-1] - viertel) * 1000
    print(f"Erste Note {abstand:+.2f} ms neben dem Schlag nach dem Vorzählen, Zustand wechselt "
          f"{(o['ende'] - k[-1] - viertel) * 1000:+.0f} ms daneben")
    assert abs(abstand) <= 3
    assert (o["state"], o["position"]) == ("counting", tick)
    assert o["log"] == ["counting", "playing", "stopped"]


def test_stopp_beim_vorzaehlen(seite):  # noqa: F811
    o = _messen(seite, "abbruch()")
    assert o["zaehlt"] == "counting" and (o["state"], o["position"]) == ("stopped", 960)
    assert len(o["klicks"]) == 2, "der schon geplante dritte Schlag kommt nicht mehr"
    assert o["noten"] == [] and o["log"] == ["counting", "stopped"]


def test_klick_im_lauf_schalten_und_nie_im_mix(seite):  # noqa: F811
    o = _messen(seite, "imLauf()")
    assert [round(k["s"], 2) for k in o["klicks"]] == [0, 0.5, 1, 3, 3.5, 4, 4.5, 5, 5.5]
    leiser = o["klicks"][6]["spitze"] / o["klicks"][5]["spitze"]
    print(f"-12 dB: Spitze {leiser:.3f}-fach, Summe des Motors {o['musik']}, Render {o['render']}")
    assert leiser == pytest.approx(10 ** (-12 / 20), rel=0.05)
    assert o["musik"] < STILL and o["render"] < STILL
