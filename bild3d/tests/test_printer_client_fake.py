"""Client (Status/Druckbefehle) gegen das Fake-Gerät: Lebenslauf, Zertifikatswechsel -> Fehler, falscher Code."""
from __future__ import annotations

import asyncio

import pytest

from backend.errors import Bild3dError
from backend.printer import client, ftps


def run(coro):
    return asyncio.run(coro)


def test_status_und_zusammenfassung(bambu_device):
    raw, fp = run(client.fetch_status(host="127.0.0.1", serial=bambu_device.serial,
                                       password=bambu_device.access_code, known_fingerprint=None,
                                       mqtt_port=bambu_device.mqtt_port))
    summary = client.summarize(raw)
    assert summary["gcode_state"] == "IDLE"
    assert "ams" in summary
    assert len(fp) == 64


def test_unbekannte_h3c_felder_bleiben_im_rohstatus(bambu_device):
    bambu_device.mqtt_broker.report_payload["print"]["unknown_h3c_tool_7_temp"] = 123.4
    raw, _fp = run(client.fetch_status(host="127.0.0.1", serial=bambu_device.serial,
                                        password=bambu_device.access_code, known_fingerprint=None,
                                        mqtt_port=bambu_device.mqtt_port))
    assert raw["print"]["unknown_h3c_tool_7_temp"] == 123.4           # nicht weggefiltert


def test_falscher_zugangscode_wird_bild3d_printer_auth_failed(bambu_device):
    with pytest.raises(Bild3dError) as err:
        run(client.fetch_status(host="127.0.0.1", serial=bambu_device.serial, password="falsch",
                                 known_fingerprint=None, mqtt_port=bambu_device.mqtt_port))
    assert err.value.code == "bild3d_printer_auth_failed"


def test_zertifikatswechsel_ist_ein_fehler_kein_stilles_weiter(bambu_device):
    _raw, fp = run(client.fetch_status(host="127.0.0.1", serial=bambu_device.serial,
                                        password=bambu_device.access_code, known_fingerprint=None,
                                        mqtt_port=bambu_device.mqtt_port))
    with pytest.raises(Bild3dError) as err:
        run(client.fetch_status(host="127.0.0.1", serial=bambu_device.serial,
                                 password=bambu_device.access_code, known_fingerprint="ANDERER-FINGERPRINT" + fp[20:],
                                 mqtt_port=bambu_device.mqtt_port))
    assert err.value.code == "bild3d_printer_cert_mismatch"


def test_gleicher_fingerprint_geht_weiter_normal(bambu_device):
    _raw, fp = run(client.fetch_status(host="127.0.0.1", serial=bambu_device.serial,
                                        password=bambu_device.access_code, known_fingerprint=None,
                                        mqtt_port=bambu_device.mqtt_port))
    raw2, fp2 = run(client.fetch_status(host="127.0.0.1", serial=bambu_device.serial,
                                         password=bambu_device.access_code, known_fingerprint=fp,
                                         mqtt_port=bambu_device.mqtt_port))
    assert fp2 == fp and raw2["print"]["gcode_state"] == "IDLE"


def test_pause_resume_stop_und_project_file_kommen_beim_fake_an(bambu_device):
    run(client.start_print(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                            known_fingerprint=None, remote_file="modell.gcode.3mf", ams_mapping=[34, 36],
                            ams_mapping2=[{"ams_id": 32, "slot_id": 6}, {"ams_id": 32, "slot_id": 8}],
                            bed_type="textured_plate", mqtt_port=bambu_device.mqtt_port))
    run(client.pause_print(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                            known_fingerprint=None, mqtt_port=bambu_device.mqtt_port))
    run(client.resume_print(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                             known_fingerprint=None, mqtt_port=bambu_device.mqtt_port))
    run(client.stop_print(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                           known_fingerprint=None, mqtt_port=bambu_device.mqtt_port))
    commands = [c["command"] for c in bambu_device.mqtt_broker.commands]
    assert commands == ["project_file", "pause", "resume", "stop"]
    first = bambu_device.mqtt_broker.commands[0]
    assert first["url"] == "brtc://emmc/modell.gcode.3mf" and first["file"] == "modell.gcode.3mf"
    assert first["md5"] == "from_sd_card" and first["param"] == "Metadata/plate_1.gcode"
    assert first["use_ams"] is True and first["ams_mapping"] == [34, 36] and first["subtask_name"] == "modell"
    assert first["ams_mapping2"] == [{"ams_id": 32, "slot_id": 6}, {"ams_id": 32, "slot_id": 8}]
    assert first["bed_type"] == "textured_plate"


def test_start_print_ohne_ams_mapping_sendet_nichts(bambu_device):
    with pytest.raises(Bild3dError) as err:
        run(client.start_print(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                                known_fingerprint=None, remote_file="modell.gcode.3mf", ams_mapping=[],
                                ams_mapping2=[], bed_type="textured_plate", mqtt_port=bambu_device.mqtt_port))
    assert err.value.code == "bild3d_printer_precheck_failed"
    assert bambu_device.mqtt_broker.commands == []


def test_upload_zertifikatswechsel_ist_fehler(bambu_device):
    fp = run(ftps.upload(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                          known_fingerprint=None, remote_name="a.3mf", data=b"x" * 10,
                          port=bambu_device.ftps_port))
    with pytest.raises(Bild3dError) as err:
        run(ftps.upload(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                         known_fingerprint="anderer" + fp[10:], remote_name="b.3mf", data=b"y" * 10,
                         port=bambu_device.ftps_port))
    assert err.value.code == "bild3d_printer_cert_mismatch"


def test_upload_zu_gross_wird_abgelehnt(bambu_device, monkeypatch):
    monkeypatch.setattr(ftps, "MAX_UPLOAD_BYTES", 10)
    with pytest.raises(Bild3dError) as err:
        run(ftps.upload(host="127.0.0.1", serial=bambu_device.serial, password=bambu_device.access_code,
                         known_fingerprint=None, remote_name="big.3mf", data=b"x" * 100,
                         port=bambu_device.ftps_port))
    assert err.value.code == "bild3d_printer_file_too_large"


def test_falscher_code_beim_upload_wird_auth_failed(bambu_device):
    with pytest.raises(Bild3dError) as err:
        run(ftps.upload(host="127.0.0.1", serial=bambu_device.serial, password="falsch",
                         known_fingerprint=None, remote_name="a.3mf", data=b"x" * 10,
                         port=bambu_device.ftps_port))
    assert err.value.code == "bild3d_printer_auth_failed"
