"""B4, B5: Der Transport im echten Browser – Loop, Springen, Stopp und Songende, gemessen an der Aufnahme."""
from __future__ import annotations

import math

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


def test_loop_ist_auf_3_ms_genau(seite):  # noqa: F811
    o = seite(path="transport").evaluate("run.loop()")
    zeiten = o["zeiten"]
    # Jeder Ton braucht gleich lang zum Anschwingen, je Tonhöhe verschieden: Es zählt der Abstand zum selben Ton davor
    abstand = [(b - a - 1) * 1000 for a, b in zip(zeiten, zeiten[4:], strict=False)]
    print(f"\n{len(zeiten)} Einsätze, erster {zeiten[0] * 1000:.2f} ms, Abweichung je Durchgang "
          f"{min(abstand):+.2f} bis {max(abstand):+.2f} ms; am Loop-Punkt {[round(v, 2) for v in abstand[::4]]}")
    assert len(zeiten) == 25, "in jedem Durchgang genau vier Töne, keiner doppelt, keiner fehlt"
    assert max(map(abs, abstand)) <= 3
    summe = [(zeiten[i] - zeiten[0] - i / 4) * 1000 for i in range(0, len(zeiten), 4)]
    assert max(map(abs, summe)) <= 3, f"läuft über die Durchgänge weg: {summe}"
    assert o["position"] == pytest.approx(o["soll"], abs=15)
    assert o["log"] == ["playing", "stopped"]


def test_ton_ueber_den_loop_punkt_hat_keine_luecke(seite):  # noqa: F811
    o = seite(path="transport").evaluate("run.luecke()")
    print("\nKleinster Pegel am Loop-Punkt zu Pegel im Ton:", [round(v, 3) for v in o])
    assert min(o) > 0.1


def test_springen_im_lauf(seite):  # noqa: F811
    o = seite(path="transport").evaluate("run.springen()")
    print("\n", o)
    assert -0.03 < o["still"] < 0.05 and o["neu"] < 0.2, "höchstens die Vorausschau"
    cent = 1200 * math.log2(o["ton"] / 659.26)
    assert abs((cent + 600) % 1200 - 600) < 40, "der neue Ton E, Orgelregister liegen Oktaven daneben"
    assert 4800 + 700 < o["position"] < 4800 + 960
    assert o["ruhe"] == 100
    assert o["log"] == ["playing", "stopped"], "Springen ist kein Zustandswechsel"


def test_nach_stopp_haengt_keine_note(seite):  # noqa: F811
    o = seite(path="transport").evaluate("run.stopp()")
    print(f"\nStill {o['still'] * 1000:.0f} ms nach Stopp", o)
    assert o["vorher"] > 0.02
    assert -0.03 < o["still"] < 1, "bis zum Stopp klingt es, danach nicht mehr"
    assert o["position"] == pytest.approx(o["soll"], abs=15)


def test_songende_und_abgebrochener_start(seite):  # noqa: F811
    o = seite(path="transport").evaluate("run.songende()")
    print("\n", o)
    assert 1 <= o["nach"] < 1.1 and o["position"] == 960
    assert o["danach"] < 0.001
    assert o["wieder"] == 0
    assert o["abgebrochen"] == "stopped"
    assert o["log"] == ["playing", "stopped", "end", "playing", "stopped"]
