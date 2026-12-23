"""E5: Eigene Samples im echten Browser – jede Einstellung gemessen, live, im Render und eingefroren gleich."""
from __future__ import annotations

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


@pytest.mark.parametrize("versatz", [0, 40], ids=["ohne-versatz", "mit-versatz"])
def test_jede_einstellung_live_render_und_eingefroren(seite, versatz):  # noqa: F811
    o = seite(path="pads").evaluate(f"run.einstellungen({versatz})")
    print()
    for art in ("live", "render"):
        for name, werte in o[art].items():
            print(art, name, werte)
    print("live gegen Render, ms:", [round(v["ms"], 3) for v in o["versatz"]], "eingefroren:", [round(v["ms"], 3) for v in o["eis"]])
    assert sorted(o["gelesen"]) == ["kurz.wav", "stufen.wav", "ton.wav"], "jede Datei nur einmal"
    for art in ("live", "render"):
        m, d = o[art], versatz / 1000
        grund = m["grund"]
        assert all(abs(x["einsatz"] - versatz) < 3 for x in m.values()), "Einsatz auf wenige Millisekunden"
        assert grund["hz"] == pytest.approx(440, abs=2) and grund["dauer"] - d == pytest.approx(0.8, abs=0.01), "klingt aus, die Note ist nur 60 ms lang"
        assert m["ausschnitt"]["hz"] == pytest.approx(880, abs=4) and m["ausschnitt"]["dauer"] - d == pytest.approx(0.25, abs=0.01)
        assert m["hoch"]["hz"] == pytest.approx(880, abs=4) and m["hoch"]["dauer"] - d == pytest.approx(0.4, abs=0.01)
        assert m["leiser"]["db"] - grund["db"] == pytest.approx(-12, abs=0.2)
        assert m["links"]["seite"] > 60 and abs(grund["seite"]) < 0.1
        assert m["anschlag"]["db"] - grund["db"] == pytest.approx(-11.9, abs=0.2)
        assert m["gruppe"]["rest"] < -80 and m["ohne"]["rest"] > grund["rest"] - 0.5, "nur dieselbe Gruppe schneidet ab"
        assert m["regler"]["seite"] < -60, "CC 10"
        # CC 7 von 100 auf 50: -12 dB. Ganz rechts liegen beide Seiten übereinander, wie beim Panorama der Spur: +3 dB
        assert m["regler"]["db"] - grund["db"] == pytest.approx(-9, abs=0.3)
    for v in [*o["versatz"], *o["eis"]]:
        assert abs(v["ms"]) < 3.1 and v["gleich"] > 0.99, v


@pytest.mark.parametrize("womit", ["stop", "seek", "loeschen", "songwechsel"])
def test_nichts_haengt(seite, womit):  # noqa: F811
    o = seite(path="pads").evaluate(f"run.still('{womit}')")
    print("\n", o)
    assert o["vorher"] > -20 and o["still"] < 0.1


def test_loop(seite):  # noqa: F811
    o = seite(path="pads").evaluate("run.loop()")
    print("\n", o)
    assert max(o["runden"]) - min(o["runden"]) < 0.5, "nichts stapelt sich"
    assert len(o["einsaetze"]) == 8 and all(abs(x - i * 0.5) < 0.004 for i, x in enumerate(o["einsaetze"]))


def test_gruppe_schneidet_waehrend_des_ausblendens(seite):  # noqa: F811
    o = seite(path="pads").evaluate("run.abschneiden()")
    print("\n", o)
    assert 0.02 < o["vorher"] < 0.4 and o["danach"] <= o["vorher"] and o["still"] < 0.001


@pytest.mark.parametrize(("datei", "code"), [("weg.wav", "sample_unavailable"), ("kaputt.wav", "sample_unavailable"), ("stunden.wav", "sample_too_large")])
def test_unbrauchbare_datei_klang_aus_dem_kit(seite, datei, code):  # noqa: F811
    o = seite(path="pads").evaluate(f"run.ersatz('{datei}')")
    print("\n", o)
    assert o["fehler"] and set(o["fehler"]) == {code} and o["eis"] == code
    assert o["kit"]["gleich"] > 0.98 and abs(o["kit"]["ms"]) < 3.1
    assert o["hz"] == pytest.approx(990, abs=8), "das gute Sample daneben spielt"


def test_vorhoeren(seite):  # noqa: F811
    o = seite(path="pads").evaluate("run.vorhoeren()")
    print("\n", o)
    assert o["rest"] == [38] and o["hz"] == pytest.approx(440, abs=2)
    assert abs(o["db"][0] - o["db"][1]) < 0.5 and o["still"] < 0.1


def test_viele_anschlaege_rechnen_zuegig(seite):  # noqa: F811
    o = seite(path="pads").evaluate("run.viele()")
    print("\n", o)
    assert o["spaet"] > -40 and o["ms"] < 30_000
