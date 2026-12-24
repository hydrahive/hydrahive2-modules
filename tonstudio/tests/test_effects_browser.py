"""J2: jeder Effekt im echten Browser gemessen, Wiedergabe gegen Render, Einfrieren, Umschalten im Lauf, Last."""
from __future__ import annotations

import json
import math

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


@pytest.fixture
def miss(seite):  # noqa: F811
    p = seite(path="effects")

    def rufen(name, *args):
        o = p.evaluate(f"run.{name}({', '.join(json.dumps(a) for a in args)})")
        print("\n", name, *args, "→", o)
        return o
    return rufen


def ungefaehr(ist, soll, abs=0.3):  # noqa: A002
    assert ist == pytest.approx(soll, abs=abs)


def test_ausgeschaltet_bleibt_der_klang_genau_gleich(miss):
    assert miss("neutral") == 0


def test_filter(miss):
    ungefaehr(miss("kurve", "filter", {"type": "lowpass", "freq": 1000}, [100, 1000, 4000]), [0, -3, -24.6], 0.5)
    ungefaehr(miss("kurve", "filter", {"type": "highpass", "freq": 1000}, [250, 1000, 8000]), [-24.1, -3, 0], 0.5)
    ungefaehr(miss("kurve", "filter", {"type": "bandpass", "freq": 1000, "q": 4}, [1000])[0], 0)
    ungefaehr(miss("kurve", "filter", {"type": "lowpass", "freq": 1000, "q": 4}, [1000])[0], 12)


def test_eq_hebt_die_richtige_frequenz_um_den_richtigen_betrag(miss):
    ungefaehr(miss("kurve", "eq", {"low_mid": {"freq": 400, "gain_db": 9, "q": 2}}, [40, 400, 6000]), [0, 9, 0])
    ungefaehr(miss("kurve", "eq", {"high_mid": {"freq": 2500, "gain_db": -12, "q": 2}}, [250, 2500]), [0, -12])
    ungefaehr(miss("kurve", "eq", {"low": {"freq": 200, "gain_db": 6}, "high": {"freq": 6000, "gain_db": -6}}, [30, 1100, 18000]), [6, 0, -6], 0.4)


def test_kompressor(miss):
    """Unter der Schwelle bleibt alles, wie es ist, darüber zählt nur 1/ratio."""
    ungefaehr(miss("kompressor", {}, [-40, -30, -12, -6]), [-40, -30, -21, -19.5], 1)
    ungefaehr(miss("kompressor", {"threshold_db": -30, "ratio": 10, "gain_db": 6}, [-50, -10]), [-44, -22], 1)


def test_verzoegerung_ist_klein_und_bekannt(miss):
    assert miss("verzoegerung", "compressor") == pytest.approx(6, abs=0.5)
    assert miss("verzoegerung", "distortion") < 3


def test_verzerrung_macht_obertoene(miss):
    wenig, viel = miss("obertoene", 0), miss("obertoene", 30)
    assert wenig["dritter"] - wenig["grund"] < -35 and viel["dritter"] - viel["grund"] == pytest.approx(-9.5, abs=2)
    assert viel["fuenfter"] - viel["grund"] > -20 and abs(viel["pegel"] - wenig["pegel"]) < 6
    ungefaehr(miss("mischung"), [0, 0, 0], 0.5)


def test_chorus_macht_breit(miss):
    o = miss("chorus")
    assert o["ohne"]["seite"] < -100 and o["mit"]["seite"] - o["mit"]["mitte"] > -15 and abs(o["mit"]["l"] - o["mit"]["r"]) < 1.5
    assert abs(o["mit"]["l"] - o["ohne"]["l"]) < 3


def test_echo_kommt_im_takt(miss):
    o = miss("echo", {"feedback": 0.5, "damping_hz": 20000})
    ungefaehr(o["l"][:5], [0, 0.25, 0.5, 0.75, 1], 0.002)
    assert o["l"] == o["r"] and o["laut"][1] - o["laut"][0] == pytest.approx(0, abs=0.3)
    assert o["laut"][2] - o["laut"][1] == pytest.approx(20 * math.log10(0.5), abs=0.7)
    ungefaehr(miss("echo", {"note": "1/4d", "feedback": 0})["l"], [0, 0.75], 0.002)


def test_echo_ping_pong_beginnt_links_und_wechselt(miss):
    o = miss("echo", {"ping_pong": True, "feedback": 0.6, "damping_hz": 20000})
    ungefaehr(o["l"][:3], [0, 0.25, 0.75], 0.002)
    ungefaehr(o["r"][:3], [0, 0.5, 1], 0.002)


def test_echo_folgt_dem_tempo(miss):
    """Ab 2 s halbes Tempo: Was davor klang, hallt im alten Abstand, danach gilt der neue. Ein kleiner Wechsel gleitet."""
    ungefaehr(miss("echo", {"note": "1/4", "feedback": 0}, [{"tick": 0, "bpm": 120}, {"tick": 1920, "bpm": 60}], 4.5, [1.8, 2.5])["l"], [1.8, 2.3, 2.5, 3.5], 0.002)
    ungefaehr(miss("echo", {"note": "1/4", "feedback": 0}, [{"tick": 0, "bpm": 120}, {"tick": 1920, "bpm": 60}], 4.5, [2])["l"], [2, 3], 0.002)
    ungefaehr(miss("echo", {"note": "1/4", "feedback": 0}, [{"tick": 0, "bpm": 120}, {"tick": 1920, "bpm": 122}], 4, [1, 3])["l"], [1, 1.5, 3, 3.4918], 0.002)


@pytest.mark.parametrize("laenge", [0.6, 2, 5])
def test_hall_klingt_in_der_eingestellten_zeit_ab(miss, laenge):
    o = miss("hall", {"length_s": laenge, "predelay_ms": 50})
    assert o["t60"] == pytest.approx(laenge, rel=0.1) and o["einsatz"] == pytest.approx(0.05, abs=0.01) and abs(o["energie"]) < 3


def test_hall_daempft_die_hoehen(miss):
    hell, dumpf = miss("hall", {"damping_hz": 20000}), miss("hall", {"damping_hz": 1000})
    assert hell["hoehen"] - dumpf["hoehen"] > 8


@pytest.mark.parametrize("fall", ["filter", "eq", "compressor", "distortion", "hall", "echo", "tempo", "gruppe", "alle", "chorus"])
def test_wiedergabe_wie_render(miss, fall):
    o = miss("wege", fall)
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    # Der Chorus schwingt frei, seine Welle steht live bei jedem Start woanders.
    ungefaehr(o["live"], o["render"], 3 if fall == "chorus" else 0.3)


def test_ton_genau_auf_dem_tempowechsel_hallt_im_neuen_abstand(miss):
    o = miss("wechsel")
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    ungefaehr(o["render"], [0, 0.25, 1, 1.5], 0.004)
    ungefaehr(o["live"], o["render"], 0.004)


def test_stumm_schweigen_auch_hall_und_echo(miss):
    o = miss("wege", "stumm")
    assert max(o["live"] + o["render"]) < -100


@pytest.mark.parametrize("art", ["sample", "clip"])
def test_hall_folgt_dem_gruppen_fader(miss, art):
    laut, leise = miss("gruppenhall", art)
    assert laut["live"] > -60
    for weg in laut:
        assert laut[weg] - leise[weg] == pytest.approx(12, abs=0.4), weg


def test_eingefroren_wirken_effekte_genau_einmal(miss):
    offen, eis = miss("eis")
    ungefaehr(eis, offen, 0.5)


def test_umschalten_im_lauf_knackt_nicht(miss):
    o, ruhe = miss("imLauf", False), miss("imLauf", True)
    if o["fehlt"] or ruhe["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    assert o["sprung"] < 0.002


def test_stopp_und_panik_beenden_auch_langen_hall(miss):
    """Stopp heißt sofort still, wie bei den Tönen. Danach klingt alles wieder."""
    o = miss("panik")
    assert o["nachStopp"] < -90 and o["nachPanik"] < -90 and o["wieder"] > -60


def test_last_mit_16_spuren(miss):
    assert miss("last")["mit"] < 8, "schneller als in Echtzeit"
