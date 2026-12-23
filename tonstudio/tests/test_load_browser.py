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
