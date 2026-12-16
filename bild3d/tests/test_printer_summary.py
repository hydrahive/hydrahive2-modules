"""Status-Zusammenfassung (`client.summarize`) gegen einen echten H3C-Report (16.12.2026, gekürzt auf die genutzten
Felder, ohne Seriennummern/RFID): Kammer, Schicht, Dateiname, Fehler/HMS mit deutschem Text, AMS je Slot, Licht, Platte."""
from __future__ import annotations

import copy
import json
from pathlib import Path

import pytest

from backend.printer import client, hms

REPORT = json.loads((Path(__file__).resolve().parent / "data" / "h3c_report.json").read_text(encoding="utf-8"))


@pytest.fixture
def raw() -> dict:
    return copy.deepcopy(REPORT)


def test_grundwerte_bleiben_wie_bisher(raw):
    s = client.summarize(raw)
    assert s["gcode_state"] == "RUNNING"
    assert s["mc_percent"] == 19 and s["mc_remaining_time"] == 42
    assert s["nozzle_temper"] == 220.0 and s["bed_temper"] == 55.0
    assert s["layer_num"] == 12 and s["total_layer_num"] == 400


def test_kammer_dateiname_platte_licht(raw):
    s = client.summarize(raw)
    assert s["chamber_temper"] == 30                         # device.ctc.info.temp, unteres Wort
    assert "chamber_target_temper" not in s                  # oberes Wort 0 = kein Ziel
    assert s["subtask_name"] == "hh_halter2"
    assert s["plate"] == {"id": "P0103", "name": "Textured PEI"}
    assert s["lights"] == {"chamber_light": "on", "work_light": "flashing"}
    assert s["print_error"] is None and s["hms"] == []


def test_kammer_mit_ziel_im_oberen_wort(raw):
    raw["print"]["device"]["ctc"]["info"]["temp"] = (45 << 16) | 38
    s = client.summarize(raw)
    assert s["chamber_temper"] == 38 and s["chamber_target_temper"] == 45


def test_kammer_alter_platz_als_rueckfall(raw):
    del raw["print"]["device"]
    raw["print"]["chamber_temper"] = 27.4
    s = client.summarize(raw)
    assert s["chamber_temper"] == 27.4 and "plate" not in s


def test_ams_je_slot_mit_aktivem_slot(raw):
    ams = client.summarize(raw)["ams"]
    assert len(ams) == 9
    first, empty, active = ams[0], ams[1], ams[8]
    assert first == {"unit": "32", "slot": 0, "empty": False, "material": "PLA", "name": "PLA Palette",
                     "color": "#0090DA", "remain": 86, "active": False}
    assert empty["empty"] is True and empty["material"] is None and empty["remain"] is None
    assert active["color"] == "#FFFFFF" and active["active"] is True and active["remain"] == 80
    assert sum(1 for t in ams if t["active"]) == 1


def test_ams_aktiv_ueber_tray_now_wenn_extruder_fehlt(raw):
    del raw["print"]["device"]["extruder"]
    raw["print"]["ams"]["tray_now"] = "4"
    ams = client.summarize(raw)["ams"]
    assert [t["slot"] for t in ams if t["active"]] == [4]


def test_ams_kein_aktiver_slot_bei_255(raw):
    del raw["print"]["device"]["extruder"]
    raw["print"]["ams"]["tray_now"] = "255"
    assert not any(t["active"] for t in client.summarize(raw)["ams"])



def test_print_error_mit_deutschem_text(raw):
    raw["print"]["print_error"] = hms.CANCELLED_ERROR
    s = client.summarize(raw, model="H3C")
    assert s["print_error"] == {"code": "0300_400C", "text": "Die Aufgabe wurde abgebrochen."}


def test_hms_mit_text_und_statusmeldung_weggefiltert(raw):
    raw["print"]["hms"] = [{"attr": 50331904, "code": 65543},
                           {"attr": 0x0C000300, "code": 0x0003000B},     # nur Zustand (erste Schicht prüfen)
                           {"attr": 1, "code": 0x00040001}]
    found = client.summarize(raw, model="H3C")["hms"]
    assert [h["code"] for h in found] == ["0300_0100_0001_0007", "0000_0001_0004_0001"]
    assert "Heizbett" in found[0]["text"] and found[0]["severity"] == "fatal"
    assert found[1]["text"] is None and found[1]["severity"] == "info"


def test_kaputte_felder_brechen_nichts():
    s = client.summarize({"print": {"gcode_state": "IDLE", "ams": {"ams": [{"id": "0", "tray": ["x", {"id": "a"}]}]},
                                    "hms": ["kaputt", {"attr": "x"}], "lights_report": "nein",
                                    "device": {"ctc": "kaputt", "plate": []}, "print_error": "x"}})
    assert s["gcode_state"] == "IDLE"
    assert s["hms"] == [] and s["print_error"] is None and s["lights"] == {}
    assert "chamber_temper" not in s and "plate" not in s
    assert s["ams"] == []


def test_leerer_report():
    leer = {"ams": [], "hms": [], "print_error": None, "lights": {}, "hotends": [], "stage_id": None, "stage": None}
    assert client.summarize({}) == leer
    assert client.summarize("kaputt") == leer


def test_summary_uebersteht_unendlich():
    """M2: `Infinity`/`NaN` im Report (json erlaubt sie) dürfen weder Parser noch Zusammenfassung sprengen."""
    raw = client._parse_report(b'{"print": {"print_error": Infinity, "layer_num": 3, "hms": [{"attr": NaN, "code": 1}],'
                               b' "device": {"ctc": {"info": {"temp": -Infinity}}}}}')
    assert raw["print"]["print_error"] is None
    out = client.summarize(raw)
    assert out["layer_num"] == 3 and out["print_error"] is None and out["hms"] == []
    from backend.printer import summary
    assert summary._int(float("inf")) is None and summary._int(float("-inf")) is None
