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


@pytest.mark.parametrize(("von", "eis"), [(0, False), (700, False), (0, True), (1300, True)])
def test_wiedergabe_wie_render(miss, von, eis):
    o = miss("wege", von, eis)
    assert o["live"] == pytest.approx(o["render"], abs=0.4) and max(o["render"]) - min(o["render"]) > 10


def test_alle_28_regler_klingen_als_kurve_wie_von_hand(miss):
    out = miss("regler")["out"]
    assert len(out) == 28
    for param, (kurve, grund) in out.items():
        # Chorus und Kompressor fangen mit einem anderen Wert an, davon bleibt ein Hauch.
        assert kurve < -45 and grund > kurve + 10, param


def test_einfrieren_nimmt_keine_kurven_in_den_klang(miss):
    assert miss("eis") == {"abweichung": 0, "laenge": True, "gueltig": True}


def test_last_mit_50000_punkten(miss):
    o = miss("last")
    assert o["mit"] < 60 and o["planen"] < 20


def test_kurve_ruht_bei_ausgeschaltetem_effekt_und_greift_beim_einschalten(miss):
    o = miss("effekt")
    assert o["ist"] == pytest.approx(o["soll"], abs=0.6) and min(o["soll"]) < -3


@pytest.mark.parametrize("fall", ["ein", "aus", "art"])
def test_kein_stoss_wenn_die_effektkette_im_lauf_neu_entsteht(miss, fall):
    """Die alte Kette ist beim Ausblenden noch zu hören und darf nicht auf ihren Regler zurückspringen."""
    o = miss("umbau", fall)
    assert o["vorher"] < -35 and o["spitze"] < max(o["vorher"], o["nachher"]) + 3


def test_ausblendung_laeuft_ueber_den_letzten_clip_hinaus(miss):
    o = miss("ende")
    assert o["ist"] == pytest.approx(o["soll"], abs=0.6) and o["steht"] == "stopped"
