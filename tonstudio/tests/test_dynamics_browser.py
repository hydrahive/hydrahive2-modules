"""J3: Seitenkette im echten Browser gemessen, Wiedergabe gegen Render."""
from __future__ import annotations

import json

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


@pytest.fixture
def miss(seite):  # noqa: F811
    p = seite(path="dynamics")

    def rufen(name, *args):
        o = p.evaluate(f"run.{name}({', '.join(json.dumps(a) for a in args)})")
        print("\n", name, *args, "→", o)
        return o
    return rufen


ALLE = [0, -20, -10, 0, 0, -20, 0, 0, -20, 0]
NUR_KICK = [0, -20, -10, 0, 0, 0, 0, 0, -20, 0]
RUHE = [0] * 10


@pytest.mark.parametrize(("fall", "soll"), [("noten", ALLE), ("tonhoehe", NUR_KICK), ("gruppe", ALLE), ("aus", RUHE), ("weg", RUHE)])
def test_seitenkette_aus_noten_auch_mit_stummem_ausloeser(miss, fall, soll):
    """10 ms nach dem Schlag 20 dB leiser, nach 100 ms Loslassen wieder da."""
    o = miss("kette", fall)
    assert o["render"] == pytest.approx(soll, abs=1.5)
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    assert o["live"] == pytest.approx(o["render"], abs=1.5)


def test_seitenkette_aus_dem_pegel_einer_audiospur(miss):
    o = miss("kette", "audio")
    # Der Klang dauert 0,1 s: So lange bleibt die Spur unten.
    assert o["render"][2] == pytest.approx(-20, abs=1.5) and o["render"][5] == pytest.approx(0, abs=0.5) and o["render"][9] > -9
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    assert o["live"] == pytest.approx(o["render"], abs=2)


@pytest.mark.parametrize(("limiter", "summe", "grenze"), [({}, 0, -1), ({"ceiling_db": -6, "release_ms": 10}, 12, -6), ({"ceiling_db": 0, "release_ms": 1000}, 24, 0)])
def test_limiter_laesst_nichts_ueber_die_obergrenze(miss, limiter, summe, grenze):
    o = miss("spitzen", limiter, summe)
    assert o["vor"] > 10 and grenze - 0.5 < o["nach"] <= grenze + 0.01


def test_ohne_limiter_bleibt_alles_wie_es_ist(miss):
    o = miss("spitzen", None, 0)
    assert o["nach"] == o["vor"]


def test_limiter_ruehrt_leises_nicht_an(miss):
    o = miss("leise")
    assert o["abweichung"] < 1e-5 and o["ms"] == pytest.approx(5, abs=0.1)


def test_limiter_verzerrt_nicht_und_laesst_wieder_los(miss):
    schnell, langsam = miss("verlauf", 50), miss("verlauf", 1000)
    for o in (schnell, langsam):
        assert o["laut"] == pytest.approx(-1, abs=0.2) and o["klirr"] < -40 and o["spaeter"] == pytest.approx(-14, abs=2)
    assert schnell["gleich"] > langsam["gleich"] + 0.5


def test_limiter_in_wiedergabe_und_render_ohne_den_klick(miss):
    ohne, mit = miss("song", False), miss("song", True)
    assert ohne["live"] > 5 and ohne["reduction"] == 0
    assert mit["live"] <= -2.99 and mit["render"] == pytest.approx(mit["live"], abs=0.2) and mit["pegel"] <= -2.9
    assert mit["reduction"] < -5 and mit["klick"] == pytest.approx(ohne["klick"], abs=0.2)


def test_limiter_umschalten_im_lauf(miss):
    """Beide Wege liegen 5 ms auseinander, beim Überblenden darf der Pegel kurz schwanken, aber nichts knacken."""
    o = miss("umschalten")
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    assert o["sprung"] < 0.002 and o["max"] - o["min"] < 7


@pytest.mark.parametrize(("fall", "soll"), [("loop", [-20, 0] * 3), ("sprung", [-20, 0] * 2), ("tempo", [-20, 0] * 3), ("schalten", [-20, 0, 0, 0, -20, 0]), ("eis", [-20, 0] * 3)])
def test_seitenkette_im_lauf(miss, fall, soll):
    o = miss("lauf", fall)
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    assert o["werte"] == pytest.approx(soll, abs=2)
