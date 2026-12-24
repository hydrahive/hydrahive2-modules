"""J4: Automations-Kurven am gemessenen Ton gegen den Sollwert aus ``valueAt``, im echten Browser."""
from __future__ import annotations

import json

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


@pytest.fixture
def miss(seite):  # noqa: F811
    p = seite(path="automation")

    def rufen(name, *args):
        o = p.evaluate(f"run.{name}({', '.join(json.dumps(a) for a in args)})")
        print("\n", name, *args, "→", o)
        if o.get("fehlt"):
            pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
        return o
    return rufen


@pytest.mark.parametrize(("fall", "von", "genau"), [
    ("gain", 0, 0.6), ("gain", 480, 0.6), ("gain", 1700, 0.6), ("tempo", 0, 0.6), ("tempo", 900, 0.6), ("pan", 0, 0.03), ("filter", 0, 0.6), ("filter", 700, 0.6),
    ("sends.echo", 0, 1), ("summe", 0, 0.6), ("gruppe", 0, 0.6), ("anteil_gruppe", 0, 1), ("aus", 0, 0.1)])
def test_verlauf_wie_valueat(miss, fall, von, genau):
    o = miss("verlauf", fall, von)
    assert len(o["ist"]) > 20 and o["ist"] == pytest.approx(o["soll"], abs=genau)


@pytest.mark.parametrize("fall", ["loop", "sprung", "drehen", "kurve", "schalten"])
def test_im_lauf_und_nach_dem_stopp(miss, fall):
    o = miss("lauf", fall)
    assert o["ist"] == pytest.approx(o["soll"], abs=0.6)
    assert o["nachStopp"] == pytest.approx(-9, abs=0.1) and o["knacken"] < 0.002
