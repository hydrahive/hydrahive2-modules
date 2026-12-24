"""K4, erstes Stück: Die Summe der Einzelspuren gegen den Mix ohne Regler, Kurve und Limiter der Summe, Wert für Wert im echten Browser."""
from __future__ import annotations

import pytest
from test_engine_browser import _renderer_mb, browser, chromium, port, seite  # noqa: F401 - Fixtures

# Zwei gleiche Render weichen um höchstens -134 dB voneinander ab (12/2026), gemessen unter der Spitze des Mixes.
GLEICH = -120
# Offen: Mit angehobenen Bässen im EQ einer Gruppe sind es bis -77 dB, weit mehr als zwischen zwei gleichen Rendern.
GRENZE = {"gruppe_eq": -70, "alles": -70}
FAELLE = ["midi", "clips", "tempo", "effekte", "gruppe_eq", "gruppe_presse", "gruppe_zerre", "hall", "echo", "kette", "kurven", "stumm", "solo", "alles"]


@pytest.mark.parametrize("fall", FAELLE)
def test_summe_ergibt_den_mix(seite, fall):  # noqa: F811
    o = seite(path="stems").evaluate(f"run.vergleich('{fall}')")
    print("\n", fall, o)
    assert o["pegel"] > -20 and o["gleich"] < GLEICH
    assert o["summe"] < GRENZE.get(fall, GLEICH)
    assert o["laengen"] == [o["n"]] and min(o["pegelJe"]) > -40
    assert min(o["ohne"]) > -30, "Gegenprobe: Fehlt eine Datei, muss es auffallen"


def test_was_eine_datei_bekommt(seite):  # noqa: F811
    p = seite(path="stems")
    namen = {f: [n[1] for n in p.evaluate(f"run.vergleich('{f}')")["namen"]] for f in ("gruppe_presse", "kette", "stumm", "solo")}
    assert namen == {"gruppe_presse": ["g", "a"], "kette": ["o", "a", "b", "z"], "stumm": ["o", "s"], "solo": ["b", "a"]}
    assert p.evaluate("run.leer()") == 0
    assert p.evaluate("run.getrennt('gruppe_presse')") > -40, "deshalb bleibt die Gruppe eine Datei"


def test_eine_nach_der_anderen(seite):  # noqa: F811
    o = seite(path="stems").evaluate("run.ablauf()")
    assert o["log"] == [x for i, n in enumerate("obk") for x in (["an", n, i, 3, 1000], ["ab", n])]
    assert o["steigt"] and o["letzter"] == 1 and o["rahmen"] == 0


@pytest.mark.parametrize(("wann", "da", "fehler"), [("vorher", 0, "AbortError"), ("rechnen", 0, "AbortError"), ("abgeben", 1, "AbortError"), ("fehler", 1, "voll")])
def test_abbruch(seite, wann, da, fehler):  # noqa: F811
    o = seite(path="stems").evaluate(f"run.abbruch('{wann}')")
    assert len(o["da"]) == da and o["fehler"] == fehler and o["rahmen"] == 0
