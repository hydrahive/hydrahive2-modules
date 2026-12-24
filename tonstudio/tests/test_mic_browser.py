"""K2: Mikrofon im echten Browser. Als Gerät dient das künstliche von Chromium, für genaue Werte ein ausgerechneter Ton.
Echte Geräte (Versatz über Lautsprecher und Luft, Bluetooth, belegtes Mikrofon) kann das nicht prüfen."""
from __future__ import annotations

import pytest
from test_engine_browser import chromium, port  # noqa: F401 - Fixtures

KUENSTLICH = ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"]


@pytest.fixture
def mikro(chromium, port):  # noqa: F811
    """Öffnet die Prüfseite mit eigenen Schaltern. Fehler auf der Seite lassen den Test scheitern."""
    offen, probleme = [], []

    def auf(*schalter, erlaubt=True):
        b = chromium.launch(args=["--autoplay-policy=no-user-gesture-required", *(schalter or KUENSTLICH)])
        offen.append(b)
        c = b.new_context()
        if erlaubt:
            c.grant_permissions(["microphone"], origin=f"http://127.0.0.1:{port}")
        s = c.new_page()
        s.set_default_timeout(15_000)
        s.on("pageerror", lambda e: probleme.append(str(e)))
        s.goto(f"http://127.0.0.1:{port}/mic")
        s.wait_for_function("window.bereit")
        return s
    yield auf
    for b in offen:
        b.close()
    assert probleme == []


def mit_klick(s, ruf):
    """Startet ``ruf`` und klickt: Ohne Klick geht das Mikrofon nicht an."""
    s.evaluate(f"() => {{ window.ergebnis = undefined; run.{ruf}.then((x) => {{ window.ergebnis = {{ x }} }}, (e) => {{ window.ergebnis = {{ x: String(e) }} }}) }}")
    s.get_by_role("button").click()
    o = s.wait_for_function("window.ergebnis").json_value()["x"]
    print("\n", ruf, "→", o)
    return o


@pytest.mark.parametrize(("sekunden", "kanaele", "last"), [(60, 1, False), (15, 2, False), (15, 1, True)])
def test_lueckenlos(mikro, sekunden, kanaele, last):
    """Jedes fehlende, doppelte oder verschobene Sample bräche den Sinus."""
    o = mikro().evaluate(f"run.lueckenlos({sekunden}, {kanaele}, {str(last).lower()})")
    print("\n", o)
    assert o["fehler"] is None and o["sekunden"] >= sekunden and 0.4 < o["vorlauf"] < 0.7
    assert o["gaps"] == [] and [b["orte"] for b in o["brueche"]] == [0] * kanaele
    assert o["spitze"] == pytest.approx(0.5, abs=0.001) and o["pegel"] == pytest.approx(0.5, abs=0.01)


def test_versatz_ist_gleich_und_faellt_weg(mikro):
    o = mikro().evaluate("run.versatz()")
    print("\n", o)
    assert max(o["spaeter"]) - min(o["spaeter"]) < 0.1, "der Weg dauert immer gleich lang"
    assert o["second"] == pytest.approx(4, abs=0.0001) and o["laenge"] == pytest.approx(2.4, abs=0.0001)
    assert o["ersterMs"] < 0.1 and o["missing"] == 0 and 0 < o["gemeldet"] < 0.5


def test_oeffnen_aufnehmen_und_wirklich_schliessen(mikro):
    o = mit_klick(mikro(), "oeffnen()")
    assert o["kanaele"] == 1 and o["filter"] == [False, False, False] and o["namen"] >= 1
    assert o["laut"] > 0.05 and o["sekunden"] > 2 and o["gaps"] == 0
    assert o["vor"] == ["live"] and o["nach"] == ["ended"] and o["stumm"] == 0


def test_filter_lassen_sich_einzeln_einschalten(mikro):
    assert mit_klick(mikro(), "oeffnen({ noiseSuppression: true })")["filter"] == [False, True, False]


def test_fehler_beim_oeffnen(mikro):
    assert mikro().evaluate("run.ohneKlick()") == "needs_click"
    assert mit_klick(mikro(), "abgebrochen()") == "aborted"
    assert mit_klick(mikro("--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream=deny", erlaubt=False), "oeffnen()") == {"fehler": "not_allowed"}
    assert mit_klick(mikro(), "oeffnen({ deviceId: 'gibt-es-nicht' })") == {"fehler": "no_device"}


def test_zugriff_mitten_in_der_aufnahme_weg(mikro):
    s = mikro()
    assert mit_klick(s, "beginnen()") is False
    s.context.clear_permissions()
    o = s.evaluate("run.abgezogen()")
    print("\n", o)
    assert o["fehler"] == "unplugged" and o["gemeldet"] == ["unplugged"] and o["zu"] and o["spuren"] == ["ended"]
    assert o["mithoeren"] is False and o["sekunden"] > 1.2 and o["neu"] == "unplugged"


def test_mithoeren_ist_aus_und_geht_nur_zum_ausgang(mikro):
    o = mikro().evaluate("run.mithoeren()")
    print("\n", o)
    assert o["aus"] is False and o["vorgabe"] == [["MediaStreamAudioSourceNode", "AudioWorkletNode"], ["AudioWorkletNode", "Ausgang"]]
    assert o["mit"] == [["MediaStreamAudioSourceNode", "GainNode"], ["GainNode", "Ausgang"]]
    assert o["danach"] is False and o["nachSchluss"] is False


def test_wie_eine_aufnahme_endet(mikro):
    o = mikro().evaluate("run.enden()")
    print("\n", o)
    assert o["warum"] == "tape_full" and o["voll"] == 48000
    assert 0 <= o["reicht"] < 0.1, "läuft bis zur gewünschten Zeit weiter"
    assert o["dritte"] == "audio_closed" and o["fehlt"] < 0.06 and o["offen"], "beim Schließen kommt der Rest noch aufs Band"
