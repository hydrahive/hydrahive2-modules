"""K4: Export-Paket im echten Browser, vom Song im Store bis zu den Bytes, die beim nachgestellten Server ankommen."""
from __future__ import annotations

import pytest
from test_engine_browser import browser, chromium, port  # noqa: F401 - Fixtures
from test_export_browser import los  # noqa: F401 - Fixture

LOOP = {"from": 960, "to": 2880}


@pytest.mark.parametrize("loop", [None, LOOP])
def test_summe_der_einzelspuren_ergibt_den_mix(los, loop):  # noqa: F811
    """Mit Gruppe, EQ, Hall, Echo, Kurve, Blenden und einem Limiter in der Summe, der arbeiten muss"""
    o = los("paket", "alles", loop)
    assert o["step"] == "done" and o["schritte"] == ["check", "render", "adjust", "upload", "stems", "convert", "done"]
    assert o["dateien"] == [["mix", []], ["track", ["o"]], ["track", ["a"]]] and len(o["laengen"]) == 1 and o["noten"] > 100
    # Angehobene Höhen im EQ einer Gruppe: siehe GRENZE in test_stems_browser.py
    assert o["summe"] < -70 and o["mix"] > -30 and o["fehlt"] > -30, "Gegenprobe: Mix mit Summe und eine fehlende Spur fallen auf"
    assert o["rahmen"] == 0 and (o["sekunden"] == pytest.approx(2, abs=1e-4) if loop else o["sekunden"] >= 7.6)


@pytest.mark.parametrize("wann", ["rechnen", "hochladen"])
def test_abbruch_in_den_einzelspuren(los, wann):  # noqa: F811
    o = los("paketAbbruch", wann)
    assert o["step"] is None and o["fehler"] is None and o["geloescht"] == 1 and o["rahmen"] == 0
    assert o["stuecke"] <= (0 if wann == "rechnen" else 2) and o["danach"] == "done"
