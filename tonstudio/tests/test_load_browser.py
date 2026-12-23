"""B6: Zeitgeber aus dem Worker und ein Song mit 15.000 Noten auf 16 Spuren, gemessen im echten Browser."""
from __future__ import annotations

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


def test_takt_kommt_aus_dem_worker(browser, port):  # noqa: F811
    page = browser.new_page()
    page.goto(f"http://127.0.0.1:{port}/load")
    page.wait_for_function("window.bereit === true")
    o = page.evaluate("run.takt()")
    print("\nTakte:", o)
    assert o["seite"] == 0, "die Zeitgeber der Seite sind für die Messung abgeschaltet"
    assert o["worker"] == pytest.approx(40, abs=8)
    assert o["wieder"] > 5
    assert o["nachStopp"] == o["nachEnde"] == 0
    assert o["ersatz"] > 25, "ohne Worker taktet die Seite"
    page.close()


def test_15000_noten_ohne_aussetzer(seite):  # noqa: F811
    page = seite(path="load")
    page.set_default_timeout(180_000)
    o = page.evaluate("run.wiedergabe()")
    print("\nWiedergabe:", o)
    assert o["noten"] == 15_000 and o["sent"] > 30_000 and o["state"] == "stopped", "der ganze Song ist gelaufen"
    assert o["late"] == 0 and min(o["minAhead"], o["minAheadStart"]) > 0
    assert o["dicht"] >= 60
    assert o["aussetzer"] == 0, "die Audio-Ausgabe hat Blöcke verpasst"
    assert o["fehlendeBloecke"] == 0 and o["stilleLive"] == o["stilleRender"] == 0
    assert -3 < o["dbMin"] <= o["dbMax"] < 3, "in jeder Zehntelsekunde so laut wie der Offline-Render"


def test_messung_erkennt_eine_stehende_seite(seite):  # noqa: F811
    late = seite(path="load").evaluate("run.gegenprobe(400)")
    print("\nVerspätet nach 400 ms Stillstand der Seite:", late)
    assert late > 0


def test_import_von_15000_noten_unter_3_s(seite):  # noqa: F811
    o = seite(path="load").evaluate("run.importieren()")
    print("\nImport:", o)
    assert (o["spuren"], o["noten"], o["gleich"]) == (16, 15_000, True)
    assert max(o["ms"]) < 3000
