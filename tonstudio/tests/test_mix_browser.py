"""J1: Gruppen und Summe im echten Browser gemessen – jede Spurart, live und im Render, Gruppenwechsel im Lauf, Klick."""
from __future__ import annotations

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


@pytest.mark.parametrize("art", ["midi", "eis", "sample", "clip", "loop"])
def test_gruppe_und_summe_wirken_genau_einmal(seite, art):  # noqa: F811
    o = seite(path="mix").evaluate(f"run.pegel('{art}')")
    print()
    for name, werte in o.items():
        print(art, name, werte)
    for weg in ("live", "render"):
        if weg not in o["grund"]:
            continue
        grund = o["grund"][weg]
        for name, minus in (("gruppe", 12), ("summe", 6), ("beide", 18), ("draussen", 0)):
            for a, b in zip(o[name][weg], grund):
                assert b - a == pytest.approx(minus, abs=0.25), (weg, name)
        links, rechts = o["links"][weg]
        assert links > grund[0] + 3 and rechts < -80, "Panorama der Gruppe"
        assert max(o["stumm"][weg]) < -80
        for name, werte in o.items():
            if name != "stumm" and name != "links":
                assert werte[weg] == pytest.approx(werte["live"], abs=0.3), "Render wie live"
    spur, gruppe, summe = o["beide"]["anzeige"]
    assert spur - gruppe == pytest.approx(12, abs=0.7) and gruppe - summe == pytest.approx(6, abs=0.7), "eigene Messpunkte"
    assert o["draussen"]["anzeige"][1] < -100, "ohne Gruppe geht nichts durch sie"


@pytest.mark.parametrize("art", ["clip", "loop", "sample", "eis", "midi"])
def test_gruppenwechsel_im_lauf(seite, art):  # noqa: F811
    o = seite(path="mix").evaluate(f"run.wechsel('{art}')")
    print("\n", art, o)
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    if art in ("clip", "loop", "sample"):          # reiner Ton
        assert o["max"] - o["min"] < 0.6 and o["sprung"] < 0.003
    else:
        assert o["max"] - o["min"] < 6


def test_klick_geht_nie_durch_die_summe(seite):  # noqa: F811
    o = seite(path="mix").evaluate("run.klick()")
    print("\n", o)
    assert o["song"] < -80 and o["klick"] > -15
