"""DA4: Steuerung (Pause, Weiter, Abbrechen, Tempo, Licht) über die Routen gegen das Fake-Gerät.

Belegt wird: jede Aktion sendet genau den richtigen MQTT-Befehl (`mqtt_broker.commands`); Abbrechen ohne
`confirm=true` -> 400 `bild3d_printer_stop_confirm_required`, NICHTS gesendet; ungültige Stufe/Licht -> 400, nichts
gesendet; alles nur mit Login-Sitzung (API-Key -> 403 `session_required`)."""
from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
import test_printer_routes as base
from backend.errors import Bild3dError
from precheck_fixtures import report
from test_printer_routes import create_printer, url

globals().update({n: getattr(base, n) for n in ("_catalog", "_mounted", "_own_printer_rows", "client", "world",
                                                 "own_keys_file")})

LED = {"_topic": "system", "sequence_id": "0", "command": "ledctrl", "led_node": "chamber_light", "led_on_time": 500,
       "led_off_time": 500, "loop_times": 0, "interval_time": 0}


@pytest.fixture
def ctl(client, world, bambu_device, monkeypatch):
    from backend.printer import client as printer_client

    bambu_device.mqtt_broker.report_payload = report()
    bambu_device.mqtt_broker.commands.clear()
    printer = create_printer(client, world["h"], host="127.0.0.1", serial=bambu_device.serial,
                             access_code=bambu_device.access_code)
    for name in ("pause_print", "resume_print", "stop_print", "set_speed", "set_light"):
        real = getattr(printer_client, name)

        async def fake(_real=real, **kw):
            return await _real(mqtt_port=bambu_device.mqtt_port, **kw)

        monkeypatch.setattr(printer_client, name, fake)
    return printer


def _post(client, world, printer, action, body=None):
    return client.post(url(f"{printer['id']}/{action}"), json=body if body is not None else {}, headers=world["h"])


def test_pause_weiter_senden_print_pause_resume(client, world, bambu_device, ctl):
    assert _post(client, world, ctl, "pause").json() == {"ok": True}
    assert _post(client, world, ctl, "resume").json() == {"ok": True}
    assert bambu_device.mqtt_broker.commands == [{"sequence_id": "0", "command": "pause", "param": ""},
                                                 {"sequence_id": "0", "command": "resume", "param": ""}]


@pytest.mark.parametrize("body", [None, {}, {"confirm": False}, {"confirm": "true"}, {"confirm": 1}])
def test_stop_ohne_confirm_ist_400_und_sendet_nichts(client, world, bambu_device, ctl, body):
    r = client.post(url(f"{ctl['id']}/stop"), headers=world["h"], **({} if body is None else {"json": body}))
    assert r.status_code == 400, r.text
    assert r.json()["detail"]["code"] == "bild3d_printer_stop_confirm_required"
    assert bambu_device.mqtt_broker.commands == []


def test_stop_mit_confirm_sendet_print_stop(client, world, bambu_device, ctl):
    r = _post(client, world, ctl, "stop", {"confirm": True})
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert bambu_device.mqtt_broker.commands == [{"sequence_id": "0", "command": "stop", "param": ""}]


@pytest.mark.parametrize("level", [1, 2, 3, 4])
def test_tempo_sendet_print_speed(client, world, bambu_device, ctl, level):
    r = _post(client, world, ctl, "speed", {"level": level})
    assert r.status_code == 200 and r.json() == {"ok": True, "level": level}
    assert bambu_device.mqtt_broker.commands == [{"sequence_id": "0", "command": "print_speed", "param": str(level)}]


@pytest.mark.parametrize("body", [{}, {"level": 0}, {"level": 5}, {"level": "2"}, {"level": True}, {"level": 2.5}])
def test_tempo_ungueltig_ist_400_und_sendet_nichts(client, world, bambu_device, ctl, body):
    r = _post(client, world, ctl, "speed", body)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_bad_input"
    assert bambu_device.mqtt_broker.commands == []


def test_licht_an_und_aus_senden_system_ledctrl(client, world, bambu_device, ctl):
    assert _post(client, world, ctl, "light", {"on": True}).json() == {"ok": True, "on": True}
    assert _post(client, world, ctl, "light", {"on": False}).json() == {"ok": True, "on": False}
    assert bambu_device.mqtt_broker.commands == [{**LED, "led_mode": "on"}, {**LED, "led_mode": "off"}]


@pytest.mark.parametrize("body", [{}, {"on": "on"}, {"on": 1}, {"on": None}])
def test_licht_ungueltig_ist_400_und_sendet_nichts(client, world, bambu_device, ctl, body):
    r = _post(client, world, ctl, "light", body)
    assert r.status_code == 400 and r.json()["detail"]["code"] == "bild3d_printer_bad_input"
    assert bambu_device.mqtt_broker.commands == []


@pytest.mark.parametrize(("action", "body"), [("speed", {"level": 2}), ("light", {"on": True}),
                                              ("stop", {"confirm": True})])
def test_api_key_darf_nicht_steuern(client, world, bambu_device, ctl, own_keys_file, action, body):
    key = base._api_key(client, world["h"])
    r = client.post(url(f"{ctl['id']}/{action}"), json=body, headers=key)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "session_required"
    assert bambu_device.mqtt_broker.commands == []


def test_fremder_drucker_ist_404_auch_ohne_gueltigen_body(client, world, bambu_device, ctl):
    for action, body in (("stop", {}), ("speed", {"level": 9}), ("light", {})):
        r = client.post(url(f"unbekannt/{action}"), json=body, headers=world["h"])
        assert r.status_code == 404, (action, r.text)
    assert bambu_device.mqtt_broker.commands == []


def test_client_prueft_stufe_und_licht_selbst():
    from backend.printer import client as printer_client
    kw = {"host": "127.0.0.1", "serial": "X", "password": "p", "known_fingerprint": None}
    for bad in (0, 5, True, "3"):
        with pytest.raises(Bild3dError):
            asyncio.run(printer_client.set_speed(level=bad, **kw))
    with pytest.raises(Bild3dError):
        asyncio.run(printer_client.set_light(on="ja", **kw))


def test_keine_agenten_werkzeuge_fuer_steuerung():
    from backend.printer import tools
    names = {t.name for t in tools.PRINTER_TOOLS}
    assert names == {"printer_list", "printer_status", "printer_upload", "printer_camera"}
    src = Path(tools.__file__).read_text(encoding="utf-8")
    for word in ("pause_print", "resume_print", "stop_print", "set_speed", "set_light"):
        assert word not in src
    assert not any(n for n in names if any(w in n for w in ("pause", "stop", "speed", "resume", "light")))
