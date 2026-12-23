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


def _live(seite, ruf: str):  # noqa: F811
    o = seite(path="live").evaluate(f"run.{ruf}")
    print("\n", ruf, o)
    return o


def _unveraendert(spur: dict) -> None:
    assert spur["pegel"] > 0.01
    assert max(abs(spur["vor"]), abs(spur["nach"])) < 0.5, "die andere Spur spielt weiter wie im Render"
    assert spur["ab"] == 0, "ohne Einbruch"


def test_stumm_und_wieder_an_im_lauf(seite):  # noqa: F811
    o = _live(seite, "stumm()")
    print(f"Stumm wirkt nach {o['a']['ab']} ms")
    assert abs(o["a"]["vor"]) < 0.5 and o["a"]["nach"] < -60 and o["a"]["ab"] <= 100
    _unveraendert(o["b"])
    o = _live(seite, "wieder_an()")
    print(f"Wieder an nach {o['a']['ab']} ms, mitten im gehaltenen Ton")
    assert o["a"]["vor"] < -60 and abs(o["a"]["nach"]) < 0.5 and o["a"]["ab"] <= 100


def test_solo_im_lauf(seite):  # noqa: F811
    o = _live(seite, "solo()")
    print(f"Solo wirkt nach {o['a']['ab']} ms")
    assert abs(o["a"]["vor"]) < 0.5 and o["a"]["nach"] < -60 and o["a"]["ab"] <= 100
    _unveraendert(o["b"])


def test_lautstaerke_im_lauf(seite):  # noqa: F811
    o = _live(seite, "lautstaerke()")
    print(f"-12 dB: gemessen {o['a']['nach'] - o['a']['vor']:.2f} dB nach {o['a']['ab']} ms")
    assert o["a"]["nach"] - o["a"]["vor"] == pytest.approx(-12, abs=0.5) and o["a"]["ab"] <= 100
    _unveraendert(o["b"])


@pytest.mark.parametrize("s", [1.1, 1.93])
def test_instrumentwechsel_im_lauf(seite, s):  # noqa: F811
    """Bei 1,93 s ist die Grundstellung für den Loop-Punkt bei 2 s schon geplant."""
    noten = _live(seite, f"instrument({s})")["noten"]
    vor, nach = [n for n in noten if n["ms"] < -250], [n for n in noten if n["ms"] > 20]
    print(f"Erste Note mit neuem Klang {nach[0]['ms']:.0f} ms nach der Änderung")
    assert all(n["alt"] > 0.9 > n["neu"] for n in vor)
    assert all(n["neu"] > 0.9 > n["alt"] for n in nach), "ab der nächsten Note, auch nach dem Loop-Punkt"


def test_verschobene_note_im_lauf(seite):  # noqa: F811
    o = _live(seite, "note()")
    assert len(o["zeiten"]) == 2, "an der alten Stelle bleibt es still"
    daneben = (o["zeiten"][1] - o["zeiten"][0] - o["ziel"]) * 1000
    print(f"Note {(o['ziel'] - o['ruf']) * 1000:.0f} ms nach der Änderung gespielt, {daneben:+.2f} ms daneben")
    assert abs(daneben) <= 3


@pytest.mark.parametrize("loop", ["false", "true"])
def test_tempowechsel_im_lauf(seite, loop):  # noqa: F811
    o = _live(seite, f"tempo({loop})")
    z = [t - o["zeiten"][0] for t in o["zeiten"]]
    i = next(k for k, t in enumerate(z) if t > o["ruf"])
    # Zwischen z[i-1] und z[i] liegt ein Viertel: x Sekunden im alten Tempo, der Rest doppelt so schnell
    x = 2 * (z[i] - z[i - 1]) - 0.5
    reaktion = (z[i - 1] + x - o["ruf"]) * 1000
    print(f"Neues Tempo nach {reaktion:.0f} ms")
    assert 100 < reaktion < 170, "nach der Vorausschau, ohne Sprung in der Songstelle"
    assert [b - a for a, b in zip(z[:i - 1], z[1:i], strict=True)] == pytest.approx([0.5] * (i - 1), abs=0.003)
    danach = [b - a for a, b in zip(z[i:], z[i + 1:], strict=False)]
    assert len(danach) >= 5 and danach == pytest.approx([0.25] * len(danach), abs=0.003)
    # Halbtöne über C. Erst C E G B, dann beweist C E G B … den Rücksprung, ohne Loop kommt nur noch D
    soll = [([0, 4, 7, 10][k % 4] if loop == "true" or k < 4 else 2) for k in range(len(z))]
    assert len(z) >= 9 and [(ist - s + 6) % 12 - 6 for ist, s in zip(o["klassen"], soll, strict=True)] == pytest.approx([0] * len(z), abs=0.4)
    assert abs(o["sprung"]) < 10


def test_geloeschte_und_neue_spur_im_lauf(seite):  # noqa: F811
    o = _live(seite, "spuren()")
    print(f"Gelöschte Spur still nach {o['weg'] * 1000:.0f} ms, neue zuerst nach {o['neu'][0] * 1000:.0f} ms zu hören")
    assert o["vor"] > 0.01 and -0.03 < o["weg"] < 0.1
    assert o["neu"][0] < 0.45, "die nächste Note hinter der Vorausschau"
    raster = [((t + o["ruf"]) % 0.25) for t in o["neu"]]
    assert max(raster) - min(raster) < 0.003 and max(raster) < 0.03, "im Takt des laufenden Songs"


def test_anderer_song_im_lauf(seite):  # noqa: F811
    o = _live(seite, "anderer()")
    print(f"Still {o['still'] * 1000:.0f} ms nach dem Wechsel")
    assert o["vor"] > 0.01 and -0.06 < o["still"] < 0.1
    assert o["state"] == "stopped" and o["position"] == 0
    cent = 1200 * math.log2(o["ton"] / 659.26)
    assert abs((cent + 600) % 1200 - 600) < 40, "danach klingt nur der neue Song"
    assert o["log"] == ["playing", "stopped", "playing", "stopped"]


def test_neue_klangbank_und_schnelle_reglerzuege_im_lauf(seite):  # noqa: F811
    p = _live(seite, "klangbank()")["pegel"]
    assert max(map(abs, p[1:4])) < 1
    assert p[-4:] == pytest.approx([-6] * 4, abs=1), "letzter Reglerzug gilt, CC 7 aus dem Song steht wieder"


def test_stopp_waehrend_eine_klangbank_laedt_behaelt_das_instrument(seite):  # noqa: F811
    o = _live(seite, "stoppBeimLaden()")
    print(f"Klangbank fertig {o['rest'] * 1000:.0f} ms vor dem geplanten Wechsel, Pegel hält zu {o['haelt']:.2f}")
    assert o["rest"] > 0, "der Fall ist getroffen: Der Wechsel aus dem Song wirkt erst nach dem Laden"
    assert o["haelt"] > 0.7, "das Klavier aus dem Song ist stehen geblieben"


def test_panic(seite):  # noqa: F811
    o = _live(seite, "panic()")
    print(f"Still {o['still'] * 1000:.0f} ms nach panic(), von Hand gespielte Note {o['still2'] * 1000:.0f} ms")
    assert o["state"] == "stopped" and o["position"] == pytest.approx(o["soll"], abs=15)
    assert -0.03 < o["still"] < 0.1
    assert o["von_hand"] > 0.01 and -0.03 < o["still2"] < 0.1
    assert o["log"] == ["playing", "stopped"]


def test_note_im_augenblick_des_stopps_haengt_nicht(seite):  # noqa: F811
    rest = _live(seite, "augenblick()")["rest"]
    assert max(rest) < 0.0001, f"{sum(r > 0.0001 for r in rest)} von {len(rest)} Stopps lassen einen Ton hängen"
