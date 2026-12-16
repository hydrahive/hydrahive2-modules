"""Vor-Druck-Prüfung (`backend/printer/precheck.py`, `job.evaluate`) mit kleinen Fixtures aus echten Daten
(`precheck_fixtures.py`). Erwartung = Live-Befund vom 16.12.2026 21:00 am echten H3C (Buddy): outMC4 rot mit genau
diesen Düsen-Fehlern, outMC5 grün mit `ams_mapping [34,36,32,28,30]`."""
from __future__ import annotations

import zipfile
import io

from precheck_fixtures import report, slice_3mf

from backend.printer import job, precheck


def test_gruen_outmc5_ams_mapping_wie_am_echten_drucker():
    result = precheck.check_bytes(slice_3mf("gruen"), report())
    assert result["ok"] is True, result["problems"]
    assert result["problems"] == []
    assert result["ams_mapping"] == [34, 36, 32, 28, 30]
    assert result["ams_mapping2"] == [{"ams_id": 32, "slot_id": s} for s in (6, 8, 4, 0, 2)]
    assert result["bed_type"] == "textured_plate" and result["notes"] == []
    assert [(f["id"], f["nozzle"], f["ok"]) for f in result["filaments"]] == [
        ("1", 7, True), ("2", 9, True), ("3", 5, True), ("4", 1, True), ("5", 3, True)]


def test_rot_outmc4_nennt_jede_falsche_und_leere_duese():
    result = precheck.check_bytes(slice_3mf("rot"), report())
    assert result["ok"] is False and result["ams_mapping"] == [] and result["ams_mapping2"] == []
    text = "\n".join(result["problems"])
    assert "Filament 1 (#000000) → Düse 1: geladen ist #0090DA" in text       # schwarz soll, blau ist drin
    assert "Filament 2 (#FFFFFF) → Düse 5: geladen ist #FCE300" in text       # weiß soll, gelb ist drin
    assert "Filament 3 (#FCE300) → Düse 4: LEER" in text
    assert "Filament 4 (#0090DA) → Düse 3: geladen ist #E24585" in text       # blau soll, pink ist drin
    assert "Filament 5 (#E24585) → Düse 2: LEER" in text
    assert len(result["problems"]) == 5


def test_falsche_md5_ist_rot():
    result = precheck.check_bytes(slice_3mf("gruen", md5="0" * 32), report())
    assert result["ok"] is False and result["md5_ok"] is False
    assert any("MD5" in p for p in result["problems"])


def test_falsche_modell_id_ist_rot_und_patch_macht_gruen_ohne_gcode_zu_aendern():
    data = slice_3mf("gruen", model_id="C13")
    assert precheck.check_bytes(data, report())["ok"] is False
    patched = precheck.patch_model_id(data)
    assert precheck.check_bytes(patched, report())["ok"] is True
    old, new = zipfile.ZipFile(io.BytesIO(data)), zipfile.ZipFile(io.BytesIO(patched))
    assert old.read("Metadata/plate_1.gcode") == new.read("Metadata/plate_1.gcode")
    no_id = precheck.patch_model_id(slice_3mf("gruen", model_id=None))
    assert precheck.read_3mf(no_id)["model_id"] == "N10"


def test_high_flow_slice_gegen_standard_hotends_ist_rot():
    data = slice_3mf("gruen")
    raw = io.BytesIO()
    with zipfile.ZipFile(io.BytesIO(data)) as src, zipfile.ZipFile(raw, "w") as dst:
        for item in src.infolist():
            body = src.read(item)
            if item.filename.endswith("slice_info.config"):
                body = body.replace(b'volume_type="Standard"', b'volume_type="High Flow"')
            dst.writestr(item, body)
    result = precheck.check_bytes(raw.getvalue(), report())
    assert result["ok"] is False and any("High Flow" in p for p in result["problems"])


def test_filament_ohne_ams_quelle_ist_problem_und_kein_mapping():
    raw = report()
    raw["print"]["device"]["nozzle"]["info"][6]["snow"] = 0x1006           # Düse 7 aus anderer Quelle gespeist
    result = precheck.check_bytes(slice_3mf("gruen"), raw)
    assert result["ok"] is False and result["ams_mapping"] == []
    assert any("Quelle ist kein AMS-3H-Slot" in p for p in result["problems"])


def test_platzanzahl_unterschied_ist_nur_hinweis():
    raw = report()
    raw["print"]["device"]["nozzle"]["info"] = [h for h in raw["print"]["device"]["nozzle"]["info"]
                                                 if h["addr_id"] != 7]       # TPU-Platz 8 fehlt im Report
    result = precheck.check_bytes(slice_3mf("gruen"), raw)
    assert result["ok"] is True and any("Hotend-Plätze" in n for n in result["notes"])


def test_unbekannte_platte_wird_textured_plate_mit_hinweis():
    raw = report()
    raw["print"]["device"]["plate"]["cur_id"] = "P9999"
    result = precheck.check_bytes(slice_3mf("gruen"), raw)
    assert result["ok"] is True and result["bed_type"] == "textured_plate"
    assert any("P9999" in n for n in result["notes"])


def test_keine_slice_datei_ist_rot_ohne_absturz():
    result = precheck.check_bytes(b"PK-kaputt", report())
    assert result["ok"] is False and result["problems"] == ["keine ZIP/3MF-Datei"]


def test_beschaeftigter_drucker_ist_rot():
    raw = report()
    raw["print"]["gcode_state"] = "RUNNING"
    result = job.evaluate(slice_3mf("gruen"), raw)
    assert result["ok"] is False and any("beschäftigt (RUNNING)" in p for p in result["problems"])
    assert job.evaluate(slice_3mf("gruen"), report())["ok"] is True
