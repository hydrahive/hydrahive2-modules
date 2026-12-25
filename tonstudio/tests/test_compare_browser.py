"""H2: Fassung gegen Vorlage messen, im echten Worker und ohne die Seite aufzuhalten."""
from __future__ import annotations

import pytest
from test_engine_browser import browser, chromium, port, seite  # noqa: F401 - Fixtures


def test_vergleich_im_worker(seite):  # noqa: F811
    o = seite(path="compare").evaluate("run.messen(60)")
    print("\nVergleich:", o)
    assert o["sure"] and o["late"] == pytest.approx(0.05, abs=0.003)
    assert min(o["tones"]["value"], o["rhythm"]["value"]) > 95
    assert o["tones"]["value"] - o["tones"]["chance"] > 25 and o["rhythm"]["value"] - o["rhythm"]["chance"] > 50
    assert o["template"]["loudness"] - o["take"]["loudness"] == pytest.approx(6.02, abs=0.3)
    assert o["luecke"] < o["ms"] / 3, "die Seite kommt während der Rechnung zum Zug"


def test_vergleich_abbrechen(seite):  # noqa: F811
    o = seite(path="compare").evaluate("run.abbrechen(60)")
    print("\nAbbruch:", o)
    assert o["ende"] == "AbortError" and o["ms"] < 200
