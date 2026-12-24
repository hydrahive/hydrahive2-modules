"""K3, zweites Stück: Mixdown im echten Browser, vom Song im Store bis zu den Bytes, die beim nachgestellten Server ankommen."""
from __future__ import annotations

import json

import pytest
import test_engine_browser as motor
from test_engine_browser import browser, chromium, port  # noqa: F401 - Fixtures

IMPORTS = {"zustand": "/export_stubs.js", "@/features/auth/useAuthStore": "/export_stubs.js", "@/shared/api-client": "/export_stubs.js"}
SEITE = f'<!doctype html><meta charset="utf-8"><script type="importmap">{json.dumps({"imports": IMPORTS})}</script>' \
        '<button>Ton an</button><script type="module" src="/export_page.js"></script>'
GRENZE = -1 + 0.01


@pytest.fixture
def los(browser, port, monkeypatch):  # noqa: F811
    """Wie ``seite``, nur mit Import-Karte: Der Store braucht zustand und zwei Dateien aus dem Kern."""
    echt = motor._content

    def inhalt(path):
        if path == "/export":
            return "text/html", SEITE.encode()
        if path in ("/export_page.js", "/export_stubs.js"):
            return "text/javascript", (motor.MODULE / "tests" / path[1:]).read_bytes()
        return echt(path)
    monkeypatch.setattr(motor, "_content", inhalt)
    # Die Karte steht in der Seite, das verbietet die CSP des Servers. In der gebauten Oberfläche gibt es sie nicht.
    monkeypatch.setattr(motor, "CSP", motor.CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"))
    page, problems = browser.new_page(), []
    page.set_default_timeout(120_000)
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.goto(f"http://127.0.0.1:{port}/export")
    page.wait_for_function("window.bereit === true")
    page.click("button")          # sonst gibt der Browser keinen Ton

    def rufen(name, *args):
        o = page.evaluate(f"run.{name}({', '.join(json.dumps(a) for a in args)})")
        print("\n", name, *args, "→", str(o)[:700])
        return o
    yield rufen
    assert problems == []


def _wie_gemeldet(o):
    """Die Meldung stimmt mit dem überein, was wirklich ankam."""
    for feld in ("loudness", "peakDb", "truePeakDb"):
        assert o["angekommen"][feld] == pytest.approx(o["report"][feld], abs=0.02), feld


@pytest.mark.parametrize(("name", "ziel", "begrenzt"), [
    ("ton", -14, False), ("laut", -14, False), ("musik", -23, False), ("musik", -14, False), ("musik", -9, True), ("midi", -14, None), ("schlag", -14, True)])
def test_zielwert(los, name, ziel, begrenzt):
    o = los("mixdown", name, {"loudness": "target"}, ziel)
    assert o["step"] == "done" and o["schritte"] == ["check", "render", "adjust", "upload", "convert", "done"]
    r = o["report"]
    _wie_gemeldet(o)
    assert o["angekommen"]["truePeakDb"] <= GRENZE and r["over"] is None
    assert r["target"] == ziel and r["offBy"] == pytest.approx(r["loudness"] - ziel, abs=1e-6)
    if begrenzt is not None:
        assert r["limited"] is begrenzt
    if name != "schlag":
        assert abs(r["offBy"]) <= 0.5


@pytest.mark.parametrize(("name", "ueber"), [("ton", None), ("laut", "clipped"), ("spitz", "between"), ("midi", None)])
def test_wie_im_mischpult(los, name, ueber):
    o = los("mixdown", name)
    assert o["step"] == "done" and o["report"]["gainDb"] == 0 and not o["report"]["limited"]
    assert o["report"]["over"] == ueber and o["report"]["target"] is o["report"]["offBy"] is None


@pytest.mark.parametrize(("name", "loop"), [("ton", None), ("ton", {"from": 960, "to": 2880}), ("limiter", {"from": 960, "to": 2880}), ("midi", None)])
def test_angekommen_gleich_render(los, name, loop):
    """Klick, Loop und der Mix vom Vergleichen stehen dabei an und dürfen nichts ändern."""
    o = los("gleich", name, loop)
    # Der Synthesizer rechnet nicht jedes Mal aufs letzte Bit gleich, ein Clip schon.
    assert o["pegel"] > 0.01 and o["fehler"] <= (1e-3 if name == "midi" else 1.1 / 2**23)
    assert o["sekunden"] == pytest.approx(2, abs=1e-4) if loop else o["sekunden"] >= 8


def test_ausklang_und_abtastrate(los):
    o = los("mixdown", "hall", {"sample_rate": 44100, "format": "mp3"})
    assert o["order"]["sample_rate"] == 44100 and o["order"]["format"] == "mp3" and o["order"]["frames"] == o["frames"]
    assert o["frames"] / 44100 > 3 and o["report"]["duration"] == pytest.approx(o["frames"] / 44100)
    assert set(o["stuecke"][:-1]) == {100_000} and sum(o["stuecke"]) == o["frames"] * 6


def test_was_nicht_geht_wird_gesagt(los):
    assert los("mixdown", "leer")["fehler"] == "empty"
    assert los("mixdown", "ton", {"range": "loop"})["fehler"] == "no_loop"
    assert los("mixdown", "still")["fehler"] == "silent"
    o = los("mixdown", "fehlt")
    assert o["fehler"] == "missing" and o["missing"] == ["weg.wav"] and o["stuecke"] == []


def test_trotzdem_exportieren_nimmt_genau_die_bestellung(los):
    o = los("rueckfrage")
    assert o["erst"] == "missing" and o["gut"]["step"] == "done" and o["gut"]["missing"] == ["weg.wav"]
    assert (o["gut"]["order"]["name"], o["gut"]["order"]["format"], o["gut"]["order"]["frames"]) == ("Refrain Demo", "mp3", 96000)
    assert o["danach"]["error"] is None and o["danach"]["asked"] is None and o["danach"]["order"] is None, "anderer Song, keine Antwort mehr"


def test_langes_sample_blendet_nach_dem_songende_aus(los):
    """Wie beim Abspielen: zehn Sekunden nach dem Ende in einer Viertelsekunde, statt mit vollem Pegel abzureißen."""
    o = los("ende", "sample", 17.5)          # der Song endet nach 8 s
    voll, leiser = o["stufen"][0], [b - a for a, b in zip(o["stufen"], o["stufen"][1:])]
    assert o["step"] == "done" and voll > 0.2 and o["letzter"] < 0.01 * voll
    assert max(leiser) <= 0.002 and min(leiser) > -0.25 * voll and o["sekunden"] == pytest.approx(18.25, abs=0.02)


@pytest.mark.parametrize("schritt", ["render", "adjust", "upload", "convert"])
def test_abbruch(los, schritt):
    o = los("abbruch", schritt)
    assert o["step"] is None and o["fehler"] is None and o["rahmen"] == 0
    assert o["geloescht"] == (1 if schritt in ("upload", "convert") else 0) and o["danach"] == "done"


def test_netzfehler(los):
    o = los("netz", False)
    assert o["step"] == "done" and o["versuche"][1] == 3 and o["bytes"] == o["soll"] and o["geloescht"] == 0
    o = los("netz", True)
    assert o["step"] is None and o["fehler"] == "TypeError" and o["versuche"] == [4] and o["geloescht"] == 1


def test_limiter_verschiebt_nichts(los):
    o = los("lage")
    assert o["begrenzt"] and o["laenge"] == 0 and o["werte"] <= 2


def test_speichergrenze(los):
    """Zwei Minuten Stereo sind 44 MB: Bei 100 MB passen zwei, die dritte wird gemeldet. Mit der Grenze des Geräts passen alle."""
    assert los("speicher", 3, 2, 100 * 2**20)["fehlt"] == ["sample_too_large"]
    assert los("speicher", 3, 2)["fehlt"] == []


def test_ueber_64_mb(los):
    """Vier Minuten sind 69 MB. Der Limiter muss dabei eingreifen."""
    o = los("lang", 4, -9)
    assert o["step"] == "done" and o["bytes"] == o["soll"] > 64 * 2**20
    assert o["report"]["limited"] and abs(o["report"]["offBy"]) <= 0.5 and o["report"]["truePeakDb"] <= GRENZE


def test_zu_lang_fuer_den_speicher(los):
    o = los("lang", 30, -14)
    assert o["fehler"] == "too_long" and o["bytes"] == 0
