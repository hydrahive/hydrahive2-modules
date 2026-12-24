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
