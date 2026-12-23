"""A7: Wiedergabe und Offline-Render desselben Songs ergeben dieselbe Musik, gemessen im echten Browser.

Der Testsong hat 18 Spuren (zwei Synth-Instanzen), zwei Schlagzeuge, eine eigene Klangbank, Tempowechsel sowie
Tonhöhenrad und Instrumentwechsel. Er spielt alle 0,5 s genau eine Note, so lässt sich jede einzeln messen.
"""
from __future__ import annotations

import math

import pytest
from test_engine_browser import STILL, browser, chromium, port, seite  # noqa: F401 - Fixtures

BLOCK_MS = 128 / 44100 * 1000       # Die Bibliothek beginnt Noten nur am Anfang eines Audio-Blocks


def _pruefe(noten: list[dict]) -> None:
    for n in noten:
        name = f"{n['art']} bei {n['soll']:.1f} s"
        n["cent"] = 1200 * math.log2(n["tonLive"] / n["tonOffline"])
        print(f"{name:20} Versatz {n['versatz']['ms']:+.2f} ms, gleich {n['versatz']['gleich']:.4f}, Einsatz live "
              f"{n['einsatzLive']:.2f} / Render {n['einsatzOffline']:.2f} ms, {n['tonLive']:.1f} / {n['tonOffline']:.1f} Hz, "
              f"{n['dbLive']:.2f} / {n['dbOffline']:.2f} dB")
    for n in noten:
        assert abs(n["versatz"]["ms"]) < BLOCK_MS + 0.1, f"Einsatz verschoben: {n}"
        assert n["versatz"]["gleich"] > 0.97, f"klingt anders: {n}"
        assert abs(n["dbLive"] - n["dbOffline"]) < 1, f"anderer Pegel: {n}"
        if n["art"].startswith("schlag"):
            continue                # Schlagzeug hat keine Tonhöhe, da zählt die Ähnlichkeit
        assert abs(n["cent"]) < 5, f"andere Tonhöhe: {n}"
        soll = 440 * 2 ** ((n["ton"] - 69) / 12)
        # Orgeln klingen je nach Register eine Oktave tiefer oder höher
        assert abs((1200 * math.log2(n["tonLive"] / soll) + 600) % 1200 - 600) < 40, f"falscher Ton: {n}"


@pytest.mark.parametrize(("ab", "neustart", "anzahl"), [(0, False, 15), (4.7, False, 5), (0, True, 15)],
                         ids=["ganz", "mitten-im-song", "neustart-nach-stopp"])
def test_wiedergabe_und_render_sind_gleich(seite, ab, neustart, anzahl):  # noqa: F811
    o = seite(path="playback").evaluate(f"run.vergleich({ab}, {str(neustart).lower()})")
    print(f"\nRender in {o['renderMs']} ms")
    assert len(o["noten"]) == anzahl
    _pruefe(o["noten"])


def test_melodie_auf_kanal_10(seite):  # noqa: F811
    print()
    _pruefe(seite(path="playback").evaluate("run.kanal10()"))


def test_stopp_ist_sofort_still(seite):  # noqa: F811
    o = seite(path="playback").evaluate("run.stopp()")
    print("\n", o)
    assert o["vorher"] > 0.01 and o["nachher"] < STILL


def test_render_beachtet_stumm_solo_und_meldet_fehlende_klangbank(seite):  # noqa: F811
    o = seite(path="playback").evaluate("run.render()")
    print("\n", o)
    assert o["an"] > 0.005
    assert o["stumm"] == o["solo"] == o["leer"] == 0
    assert o["fehlt"] == o["kaputt"] == "soundfont_unavailable"
