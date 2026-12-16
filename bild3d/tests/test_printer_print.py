"""Routen `/precheck` und `/print` (D2/D3, Weg a) gegen das Fake-Gerät (MQTT + Datei-Tunnel :6000).

Das Fake-Gerät meldet `device.nozzle` aus dem echten pushall (`precheck_fixtures.report`) und zeichnet jeden
`print.*`-Befehl auf (`mqtt_broker.commands`) bzw. jede hochgeladene Datei (`tunnel_server.files`). Belegt wird:
grüne Prüfung -> Upload + `project_file` mit `brtc://emmc/<name>` und dem ams_mapping der Prüfung; rote Prüfung ->
409 `bild3d_printer_precheck_failed`, NICHTS hochgeladen, NICHTS gesendet."""
from __future__ import annotations

import pytest
from precheck_fixtures import report, slice_3mf

import test_printer_routes as base
from test_printer_routes import create_printer, url

globals().update({n: getattr(base, n) for n in ("_catalog", "_mounted", "_own_printer_rows", "client", "world")})

NAME = "hydra_bunt.gcode.3mf"


@pytest.fixture
def fake_world(client, world, bambu_device, monkeypatch, tmp_path):
    from backend.printer import client as printer_client
    from backend.printer import routes_print

    bambu_device.mqtt_broker.report_payload = report()
    bambu_device.mqtt_broker.commands.clear()
    printer = create_printer(client, world["h"], host="127.0.0.1", serial=bambu_device.serial,
                             access_code=bambu_device.access_code)
    monkeypatch.setattr(routes_print, "_workspace", lambda who, project_id: tmp_path.resolve())
    real_status, real_start = printer_client.fetch_status, printer_client.start_print
    real_upload = routes_print.tunnel6000.upload

    async def status(**kw):
        return await real_status(mqtt_port=bambu_device.mqtt_port, **kw)

    async def start(**kw):
        return await real_start(mqtt_port=bambu_device.mqtt_port, **kw)

    async def upload(**kw):
        return await real_upload(port=bambu_device.tunnel_port, **kw)

    monkeypatch.setattr(printer_client, "fetch_status", status)
    monkeypatch.setattr(printer_client, "start_print", start)
    monkeypatch.setattr(routes_print.tunnel6000, "upload", upload)
    return printer, tmp_path, dict(bambu_device.tunnel_server.files)   # vorbelegte Dateien des Fakes


def _post(client, world, printer, action, **body):
    return client.post(url(f"{printer['id']}/{action}"), json={"project_id": "p", "path": NAME, **body},
                       headers=world["h"])


def test_precheck_route_gruen_liefert_mapping_und_sendet_nichts(client, world, bambu_device, fake_world):
    printer, ws, _before = fake_world
    (ws / NAME).write_bytes(slice_3mf("gruen"))
    r = _post(client, world, printer, "precheck")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ok"] is True and body["ams_mapping"] == [34, 36, 32, 28, 30] and body["path"] == NAME
    assert body["gcode_state"] == "IDLE" and body["patched_path"] is None
    assert bambu_device.mqtt_broker.commands == [] and bambu_device.tunnel_server.files == fake_world[2]
    assert base.SECRET_CODE not in r.text and bambu_device.access_code not in r.text


def test_precheck_route_rot_listet_die_duesen(client, world, bambu_device, fake_world):
    printer, ws, _before = fake_world
    (ws / NAME).write_bytes(slice_3mf("rot"))
    body = _post(client, world, printer, "precheck").json()
    assert body["ok"] is False and len(body["problems"]) == 5
    assert "Filament 3 (#FCE300) → Düse 4: LEER" in body["problems"]


def test_precheck_patch_legt_kopie_daneben_und_prueft_sie(client, world, fake_world):
    printer, ws, _before = fake_world
    original = slice_3mf("gruen", model_id="C13")
    (ws / NAME).write_bytes(original)
    body = _post(client, world, printer, "precheck", patch=True).json()
    assert body["ok"] is True and body["patched_path"] == "hydra_bunt_n10.gcode.3mf"
    assert (ws / NAME).read_bytes() == original                          # Original unverändert
    assert (ws / "hydra_bunt_n10.gcode.3mf").is_file()
    assert _post(client, world, printer, "precheck").json()["ok"] is False   # ohne patch weiter rot


def test_print_gruen_laedt_hoch_und_startet_mit_mapping_der_pruefung(client, world, bambu_device, fake_world):
    printer, ws, _before = fake_world
    data = slice_3mf("gruen")
    (ws / NAME).write_bytes(data)
    r = _post(client, world, printer, "print", confirm=True)
    assert r.status_code == 200, r.text
    assert bambu_device.tunnel_server.files[NAME] == data                 # dieselben Bytes wie geprüft
    [cmd] = bambu_device.mqtt_broker.commands
    assert cmd["command"] == "project_file" and cmd["url"] == f"brtc://emmc/{NAME}" and cmd["file"] == NAME
    assert cmd["md5"] == "from_sd_card" and cmd["param"] == "Metadata/plate_1.gcode" and cmd["use_ams"] is True
    assert cmd["ams_mapping"] == [34, 36, 32, 28, 30]
    assert cmd["ams_mapping2"] == [{"ams_id": 32, "slot_id": s} for s in (6, 8, 4, 0, 2)]
    assert cmd["bed_type"] == "textured_plate"
    assert r.json()["url"] == f"brtc://emmc/{NAME}"


def test_print_rot_blockiert_start_nichts_hochgeladen_nichts_gesendet(client, world, bambu_device, fake_world):
    printer, ws, _before = fake_world
    (ws / NAME).write_bytes(slice_3mf("rot"))
    r = _post(client, world, printer, "print", confirm=True)
    assert r.status_code == 409
    detail = r.json()["detail"]
    assert detail["code"] == "bild3d_printer_precheck_failed" and len(detail["params"]["problems"]) == 5
    assert bambu_device.mqtt_broker.commands == [] and bambu_device.tunnel_server.files == fake_world[2]


def test_print_drucker_beschaeftigt_blockiert(client, world, bambu_device, fake_world):
    printer, ws, _before = fake_world
    bambu_device.mqtt_broker.report_payload["print"]["gcode_state"] = "RUNNING"
    (ws / NAME).write_bytes(slice_3mf("gruen"))
    r = _post(client, world, printer, "print", confirm=True)
    assert r.status_code == 409 and bambu_device.mqtt_broker.commands == []


def test_print_ohne_confirm_prueft_nicht_einmal(client, world, bambu_device, fake_world):
    printer, ws, _before = fake_world
    (ws / NAME).write_bytes(slice_3mf("gruen"))
    for confirm in (None, False, "true", 1):
        r = _post(client, world, printer, "print", **({} if confirm is None else {"confirm": confirm}))
        assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_confirm_required"
    assert bambu_device.mqtt_broker.commands == [] and bambu_device.tunnel_server.files == fake_world[2]


@pytest.mark.parametrize("bad", ["../x.gcode.3mf", "a\r\nb.gcode.3mf", "teil.gcode", "/etc/passwd"])
def test_n7_druckstart_pfad_nach_muster(client, world, bambu_device, fake_world, bad):
    printer, _ws, _before = fake_world
    r = client.post(url(f"{printer['id']}/print"), json={"confirm": True, "project_id": "p", "path": bad},
                    headers=world["h"])
    assert r.status_code == 400 and bambu_device.mqtt_broker.commands == []


def test_print_symlink_wird_nicht_gelesen(client, world, bambu_device, fake_world, tmp_path_factory):
    printer, ws, _before = fake_world
    outside = tmp_path_factory.mktemp("aussen") / "echt.gcode.3mf"
    outside.write_bytes(slice_3mf("gruen"))
    (ws / NAME).symlink_to(outside)
    r = _post(client, world, printer, "print", confirm=True)
    assert r.status_code == 400 and bambu_device.mqtt_broker.commands == []


def test_precheck_fremder_drucker_404_ohne_freigabe_403(client, world, fake_world):
    printer, ws, _before = fake_world
    (ws / NAME).write_bytes(slice_3mf("gruen"))
    assert _post(client, {"h": world["h2"]}, printer, "precheck").status_code == 404
    assert _post(client, {"h": world["hn"]}, printer, "precheck").status_code == 403
