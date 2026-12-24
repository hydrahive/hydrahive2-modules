"""K3, erstes Stück: Audiospuren im Render. Im echten Browser gegen die Wiedergabe und gegen den ausgerechneten Klang."""
from __future__ import annotations

import json

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


@pytest.fixture
def miss(seite):  # noqa: F811
    p = seite(path="clips")

    def rufen(name, *args):
        o = p.evaluate(f"run.{name}({', '.join(json.dumps(a) for a in args)})")
        print("\n", name, *args, "→", o)
        return o
    return rufen


@pytest.mark.parametrize("von", [0, 0.7, 1.3, 2])
def test_clip_mit_blenden_stimmt_wert_fuer_wert(miss, von):
    """Auch ein Render ab der Mitte beginnt an der richtigen Stelle im Klang, mit dem Stand der Blende dort."""
    o = miss("genau", von)
    assert o["pegel"] > 0.05 and o["fehler"] < 0.0005


@pytest.mark.parametrize(("fall", "tick"), [
    ("tempo", 0), ("tempo", 960), ("blenden", 0), ("blenden", 672), ("blenden", 1920), ("schlaege", 0), ("hall", 0), ("kurve", 0), ("kurve", 1200), ("kette", 0), ("kette_gruppe", 0), ("gemischt", 0)])
def test_render_wie_wiedergabe(miss, fall, tick):
    # Der Synthesizer setzt live und im Render bis zu 2 ms versetzt ein, auch ohne Audiospur. In kurzen Fenstern zählte nur das.
    o = miss("vergleich", fall, tick, 0.2 if fall == "gemischt" else 0.05)
    if o["fehlt"]:
        pytest.skip("Die Aufnahme hat Lücken, der Rechner war zu langsam")
    assert o["stellen"] > 5 and o["laut"] > -30
    assert o["schlimmste"][3] <= 0.2, "Pegel"
    live, render = o["einsatz"]
    assert render and live == pytest.approx(render, abs=0.005), "Einsätze"


def test_kurven_auf_audiospur_und_gruppe(miss):
    # Spur: -20 → 0 dB bis 1,5 s, dann bis -9 bei 2 s. Gruppe: 0 → -12 dB bis 2,5 s
    zeiten = [0, 0.75, 1.5, 1.75, 2.3]
    soll = [0, 10 - 3.6, 20 - 7.2, 15.5 - 8.4, 11 - 11.04]
    assert miss("stellen", "kurve", zeiten) == pytest.approx(soll, abs=0.2)


@pytest.mark.parametrize("fall", ["kette", "kette_gruppe"])
def test_audiospur_als_ausloeser_und_ziel(miss, fall):
    """Der stumme Auslöser senkt um 20 dB. Zu hören ist er dabei nicht: Zwischen den Schlägen steht genau der Ton."""
    werte = miss("stellen", fall, [0.45, 0.56, 0.95, 1.06, 1.7, 1.81])
    assert werte == pytest.approx([0, -20, 0, -20, 0, -20], abs=0.5)


def test_leere_songs_und_fehlende_dateien(miss):
    o = miss("leer")
    assert o["nurAudio"] > -20 and o["bereich"] == o["midiLeer"] == 1
    assert max(o["dahinter"], o["ohneSpur"], o["ohneClip"]) < -100
    assert o["fehlt"] == [["weg.wav", ["a"]]] and o["trotzdem"] > -20


def test_vorlage_und_einfrieren_ohne_audiospuren(miss):
    o = miss("vorlage")
    assert o["ids"] == ["o"] and o["laut"] > -40 and o["abstand"] < -90 and o["eis"] < -90
    assert o["kette"] == ["o", "b"] and o["weicht"] > -40 and o["nurAusloeser"] < -100


# ── K1: Clips bearbeiten ───────────────────────────────────────────────────────

def test_geteilter_clip_klingt_wie_der_ungeteilte(miss):
    o = miss("geteilt")
    assert o["teile"] == 3 and o["pegel"] > 0.2 and o["fehler"] < 1e-5


@pytest.mark.parametrize("tempo", [0.5, 0.8, 1.25, 2])
def test_eigenes_tempo_nimmt_den_gedehnten_klang(miss, tempo):
    """Nur der Weg des gedehnten Klangs bis in den Render, mit einem ausgerechneten Ersatz statt der Bibliothek."""
    o = miss("tempo", tempo)
    assert o["pegel"] > 0.2 and o["fehler"] < 0.0005 and o["teile"] == 2
    assert o["naht"] < 1e-5 and o["gerechnet"] == 1, "geteilt klingt es gleich und wird nicht neu gerechnet"


@pytest.mark.parametrize("rate", [44100, 48000])
@pytest.mark.parametrize("tempo", [0.5, 0.8, 1.25, 2])
def test_dehnen_aendert_das_tempo_und_nicht_die_tonhoehe(miss, tempo, rate):
    o = miss("dehnen", tempo, rate)
    assert o["laenge"] <= 1 and o["cent"] < 3
    assert o["leise"] > -1 and o["laut"] < 1, "auch in den ersten und letzten 50 ms"
    assert max(abs(v) for v in o["versatz"]) < 8, "Schläge sitzen (ms)"


def test_dehnen_oft_und_fehler(miss):
    assert miss("dehnenOft", 160) == {"gleich": True, "fehler": "stretch_unavailable"}


def test_dehnen_haelt_die_seite_nicht_an(miss):
    o = miss("dehnenLang")
    assert o["sekunden"] == pytest.approx(375, abs=0.001) and o["ms"] < 60_000 and o["stau"] < 1500


@pytest.mark.parametrize("gleich", [False, True])
def test_ueberblendung_ohne_loch(miss, gleich):
    o = miss("ueberblendung", gleich)
    assert o["tiefste"] > -0.3 and o["hoechste"] < 0.3


@pytest.mark.parametrize("tat", ["teilen", "blende", "weg"])
def test_aenderung_im_lauf_stoert_nichts(miss, tat):
    for _ in range(4):
        o = miss("im_lauf", tat)
        if not o["fehlt"]:
            break
    assert not o["fehlt"], "vier Aufnahmen hintereinander hatten Lücken"
    assert o["wann"] < 1.2 and o["nachbar"] <= 0.1, "die Nachbarspur läuft durch"
    assert o["vorher"] <= 0.1
    if tat == "teilen":
        assert o["danach"] <= 0.1, "auch über den Schnitt hinweg"
    if tat == "weg":
        assert o["ende"] < -80
