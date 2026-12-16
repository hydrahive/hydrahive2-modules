"""D5: Hotend-Regal (9 Plätze) und deutsche Phase im Status (`client.summarize`).

Daten: `data/precheck/h3c_nozzles.json` = `device.nozzle` + `device.plate` aus dem pushall von Tills H3C (16.12.2026).
Erwartung = Tills Belegung: Düse 1 blau (Slot 0), 3 pink (2), 5 gelb (4), 7 schwarz (6), 9 weiß (8),
2/4/6 leer, 8 = HT01 (TPU) leer.
"""
from __future__ import annotations

import precheck_fixtures as fx
import pytest
from backend.printer import client, stages


def test_hotend_regal_wie_am_display():
    s = client.summarize(fx.report())
    regal = s["hotends"]
    assert [h["nozzle"] for h in regal] == list(range(1, 10))
    belegt = {h["nozzle"]: (h["color"], h["source_slot"]) for h in regal if h["loaded"]}
    assert belegt == {1: ("#0090DA", 0), 3: ("#E24585", 2), 5: ("#FCE300", 4), 7: ("#000000", 6), 9: ("#FFFFFF", 8)}
    leer = [h for h in regal if not h["loaded"]]
    assert [h["nozzle"] for h in leer] == [2, 4, 6, 8]
    assert all(h["color"] is None and h["source_slot"] is None for h in leer)
    assert [h["type"] for h in regal] == ["HS01"] * 7 + ["HT01", "HS01"]
    assert [h["flow"] for h in regal] == ["Standard"] * 7 + ["TPU", "Standard"]
    assert all(h["wear"] == 0.0 for h in regal)
    assert set(regal[0]) == {"nozzle", "type", "flow", "loaded", "color", "source_slot", "wear"}


def test_hotend_regal_ohne_nozzle_block_ist_leer():
    assert client.summarize({"print": {"gcode_state": "IDLE"}})["hotends"] == []


def test_hotend_kaputte_eintraege_fallen_weg():
    raw = fx.report()
    info = raw["print"]["device"]["nozzle"]["info"]
    info[0]["addr_id"] = "x"                                  # kein int → Eintrag fällt weg
    info[1]["wear"] = "viel"                                  # kein Zahlwert → None
    info.append("quatsch")
    regal = client.summarize(raw)["hotends"]
    assert [h["nozzle"] for h in regal] == list(range(2, 10))
    assert regal[0]["wear"] is None


def test_phase_idle_ist_null():
    raw = fx.report()
    for idle in (-1, 255):
        raw["print"]["stg_cur"] = idle
        s = client.summarize(raw)
        assert s["stage"] is None and s["stage_id"] == idle
    del raw["print"]["stg_cur"]
    assert client.summarize(raw)["stage"] is None


@pytest.mark.parametrize(("sid", "text"), [(0, "Druckt"), (39, "Düsen-Versatz kalibrieren"), (2, "Heizbett vorheizen"),
                                           (49, "Kammer heizen"), (82, "Heizbett stabilisieren"), ("39", "Düsen-Versatz kalibrieren")])
def test_phase_deutsch(sid, text):
    raw = fx.report()
    raw["print"]["stg_cur"] = sid
    assert client.summarize(raw)["stage"] == text


@pytest.mark.parametrize("sid", [78, 999, -5, None, "abc", True, float("inf")])
def test_phase_unbekannt_ist_null(sid):
    assert stages.stage_text(sid) is None


def test_phasentabelle_ist_deutsch_und_vollstaendig():
    assert set(range(78)) | {82} == set(stages.STAGES_DE)
    assert all(t and "_" not in t for t in stages.STAGES_DE.values())   # keine englischen Schlüsselwörter
