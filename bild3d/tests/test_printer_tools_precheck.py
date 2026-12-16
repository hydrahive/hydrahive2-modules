"""Agenten-Werkzeug `printer_precheck` (Weg a): prüft nur, lädt nie hoch, startet nie. Gegen das Fake-Gerät mit dem
echten Hotend-Regal (`precheck_fixtures.report`). Fixtures/Helfer aus `test_printer_tools.py`."""
from __future__ import annotations

import pytest
from precheck_fixtures import report, slice_3mf

import test_printer_tools as base
from backend.printer import client as printer_client
from backend.printer import tools_precheck
from test_printer_tools import ctx_for, make_printer, run

globals().update({n: getattr(base, n) for n in ("_catalog", "_own_printer_rows", "admin", "normal")})

NAME = "hydra_bunt.gcode.3mf"
TOOL = tools_precheck.PRINTER_PRECHECK


@pytest.fixture
def device_printer(admin, bambu_device, monkeypatch):
    from backend.printer import credentials

    bambu_device.mqtt_broker.report_payload = report()
    bambu_device.mqtt_broker.commands.clear()
    pid = make_printer(admin)
    monkeypatch.setattr(credentials, "get_access_code", lambda username, printer_id: bambu_device.access_code)
    monkeypatch.setattr("backend.printer.net_guard.resolve_private_ip", lambda host: "127.0.0.1")
    real = printer_client.fetch_status

    async def status(**kw):
        return await real(**{**kw, "host": "127.0.0.1", "serial": bambu_device.serial},
                          mqtt_port=bambu_device.mqtt_port)

    async def boom(**kw):
        raise AssertionError("printer_precheck darf nie starten oder hochladen")

    monkeypatch.setattr(printer_client, "fetch_status", status)
    monkeypatch.setattr(printer_client, "start_print", boom)
    monkeypatch.setattr("backend.printer.tunnel6000.upload", boom)
    return pid


def test_werkzeug_gruen_mit_mapping_und_hinweis(workspace, admin, bambu_device, device_printer):
    (workspace / NAME).write_bytes(slice_3mf("gruen"))
    result = run(TOOL.execute({"printer_id": device_printer, "path": NAME}, ctx_for(admin, workspace)))
    assert result.success, result.error
    out = result.output
    assert out["ok"] is True and out["ams_mapping"] == [34, 36, 32, 28, 30] and out["path"] == NAME
    assert "nichts gestartet" in out["note"] and bambu_device.mqtt_broker.commands == []
    assert bambu_device.access_code not in str(out)


def test_werkzeug_rot_listet_probleme(workspace, admin, device_printer):
    (workspace / NAME).write_bytes(slice_3mf("rot"))
    out = run(TOOL.execute({"printer_id": device_printer, "path": NAME}, ctx_for(admin, workspace))).output
    assert out["ok"] is False and "Filament 5 (#E24585) → Düse 2: LEER" in out["problems"]


def test_werkzeug_patch_legt_kopie_an(workspace, admin, device_printer):
    (workspace / NAME).write_bytes(slice_3mf("gruen", model_id="C13"))
    out = run(TOOL.execute({"printer_id": device_printer, "path": NAME, "patch": True},
                           ctx_for(admin, workspace))).output
    assert out["ok"] is True and out["patched_path"] == "hydra_bunt_n10.gcode.3mf"
    assert (workspace / "hydra_bunt_n10.gcode.3mf").is_file()


def test_werkzeug_ohne_freigabe_abgelehnt(workspace, normal):
    (workspace / NAME).write_bytes(slice_3mf("gruen"))
    result = run(TOOL.execute({"printer_id": "egal", "path": NAME}, ctx_for(normal, workspace)))
    assert not result.success and result.metadata["code"] == "bild3d_forbidden"


def test_werkzeug_fremder_drucker_und_falscher_name(workspace, admin, normal):
    pid = make_printer(normal)
    (workspace / NAME).write_bytes(slice_3mf("gruen"))
    result = run(TOOL.execute({"printer_id": pid, "path": NAME}, ctx_for(admin, workspace)))
    assert result.metadata["code"] == "bild3d_printer_not_found"
    own = make_printer(admin)
    (workspace / "teil.gcode").write_bytes(b"x")
    result = run(TOOL.execute({"printer_id": own, "path": "teil.gcode"}, ctx_for(admin, workspace)))
    assert result.metadata["code"] == "bild3d_printer_bad_input"
