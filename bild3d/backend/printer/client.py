"""Hoher Client: Status abfragen (`pushall`) und Druckbefehle (`print.project_file`, `pause`/`resume`/`stop`).

Befehls-JSON nach OpenBambuAPI (`mqtt.md`, Context7 `/doridian/openbambuapi`, nachgeschlagen 03.12.2026):
  pushing.pushall       -> Status, Report enthält den vollen `print`-Block (X1-Serie; P1 nur Deltas).
  print.project_file    -> Druckstart von einer schon hochgeladenen Datei; am H3C ohne SD-Karte liegt sie im
                           internen Speicher (`url: brtc://emmc/<name>`, `md5: from_sd_card`, Upload über :6000).
  print.pause / .resume / .stop -> ohne Parameter.
  print.print_speed     -> `param` "1".."4" = leise / normal / sport / turbo (Report-Feld `spd_lvl`).
  system.ledctrl        -> Kammerlicht: `led_node: chamber_light`, `led_mode: on|off` + Blinkfelder (am echten H3C
                           am 16.12.2026 geschaltet, `_work/bambu/h3c/h3c.py light`; Bestätigung kommt als `lights_report`).

Status-Feldnamen werden NICHT geraten: `raw` enthält den vollen Report, `summarize` nur die am echten H3C
gemessenen Felder (siehe `summary.py`) -- alles, was im Report sonst noch steht, bleibt in `raw` und wird nicht
entfernt.

`mqtt_port` ist nur für Tests gedacht (Fake-Gerät auf einem freien Port statt 8883); in Betrieb bleibt es beim
Standard.
"""
from __future__ import annotations

import json
import logging
import re

from ..errors import Bild3dError
from . import mqtt, net_guard, summary

logger = logging.getLogger(__name__)

PUSHALL_SEQ = "0"
PLATE_GCODE = "Metadata/plate_1.gcode"
SPEED_LEVELS = (1, 2, 3, 4)          # leise, normal, sport, turbo

def _bad(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_printer_protocol_error", detail)


def _parse_report(payload: bytes) -> dict:
    try:
        data = json.loads(payload.decode("utf-8", errors="strict"), parse_constant=lambda _c: None)  # NaN/Infinity -> None
    except (UnicodeDecodeError, ValueError) as exc:
        raise _bad("Report ist kein gültiges JSON") from exc
    if not isinstance(data, dict):
        raise _bad("Report hat kein Objekt als Wurzel")
    return data


def summarize(raw: dict, model: str = "") -> dict:
    """Belegte Felder des Reports (Details in `summary.py`); der volle Report bleibt in `raw`/`last_status_json`."""
    return summary.summarize(raw, model)


async def fetch_status(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                        timeout_reports: int = 5, mqtt_port: int = mqtt.MQTT_PORT) -> tuple[dict, str | None]:
    """Fragt `pushall` ab und wartet auf den passenden Report. Gibt (Rohstatus, Zertifikat-Fingerprint) zurück."""
    async with mqtt.BambuMqttClient(host=host, serial=serial, username="bblp", password=password,
                                     known_fingerprint=known_fingerprint, port=mqtt_port) as client:
        await client.subscribe_report()
        request = json.dumps({"pushing": {"sequence_id": PUSHALL_SEQ, "command": "pushall",
                                           "version": 1, "push_target": 1}}).encode("utf-8")
        await client.publish_request(request)
        for _ in range(timeout_reports):
            payload = await client.read_report()
            if payload is None:
                continue
            report = _parse_report(payload)
            # pushall-Antwort erkennt man am `print`-Block mit `gcode_state` oder `ams` -- erste brauchbare Antwort nehmen.
            inner = report.get("print", {})
            if isinstance(inner, dict) and ("gcode_state" in inner or "ams" in inner):
                return report, client.cert_fingerprint
        raise Bild3dError("bild3d_printer_unreachable", "kein brauchbarer Report erhalten")


async def _send_print_command(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                               command: str, param: dict | None = None,
                               mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    body = {"print": {"sequence_id": "0", "command": command, "param": ""}}
    if param:
        body["print"].update(param)
    async with mqtt.BambuMqttClient(host=host, serial=serial, username="bblp", password=password,
                                     known_fingerprint=known_fingerprint, port=mqtt_port) as client:
        await client.publish_request(json.dumps(body).encode("utf-8"))
        return client.cert_fingerprint


async def _send_system_command(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                                body: dict, mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    async with mqtt.BambuMqttClient(host=host, serial=serial, username="bblp", password=password,
                                     known_fingerprint=known_fingerprint, port=mqtt_port) as client:
        await client.publish_request(json.dumps({"system": {"sequence_id": "0", **body}}).encode("utf-8"))
        return client.cert_fingerprint


async def start_print(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                       remote_file: str, ams_mapping: list[int], ams_mapping2: list[dict], bed_type: str,
                       bed_leveling: bool = True, plate_gcode: str = PLATE_GCODE,
                       mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    """`print.project_file` für eine über :6000 in den internen Speicher geladene Datei (Zieldokument L5, Stolperstein
    13; am echten H3C am 16.12.2026 so gestartet, `_work/bambu/h3c/h3c.py start`). `ams_mapping`/`ams_mapping2`/
    `bed_type` kommen aus der Vor-Druck-Prüfung (`precheck.check`) -- der Aufrufer startet nur bei grüner Prüfung.
    Feldnamen nach open-bamboo-networking `src/print_job.cpp` (AGPL, nur gelesen, kein Code übernommen)."""
    if not net_guard.REMOTE_NAME.fullmatch(remote_file or "") or not net_guard.PLATE_GCODE.fullmatch(plate_gcode):
        raise Bild3dError("bild3d_printer_bad_input", "Datei- oder Plattenangabe ungültig")
    if not ams_mapping or len(ams_mapping) != len(ams_mapping2):
        raise Bild3dError("bild3d_printer_precheck_failed", "ams_mapping fehlt")
    subtask = re.sub(r"(\.gcode)?\.3mf$", "", remote_file, flags=re.IGNORECASE)
    return await _send_print_command(
        host=host, serial=serial, password=password, known_fingerprint=known_fingerprint,
        command="project_file", mqtt_port=mqtt_port,
        param={"param": plate_gcode, "project_id": "0", "profile_id": "0", "task_id": "0", "subtask_id": "0",
               "subtask_name": subtask, "file": remote_file, "url": f"brtc://emmc/{remote_file}",
               "md5": "from_sd_card", "bed_type": bed_type, "bed_leveling": bed_leveling,
               "auto_bed_leveling": 1 if bed_leveling else 0, "flow_cali": False, "vibration_cali": False,
               "layer_inspect": True, "timelapse": False, "use_ams": True, "ams_mapping": list(ams_mapping),
               "ams_mapping2": [dict(m) for m in ams_mapping2], "cfg": "0", "extrude_cali_flag": 0})


async def pause_print(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                       mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    return await _send_print_command(host=host, serial=serial, password=password,
                                      known_fingerprint=known_fingerprint, command="pause", mqtt_port=mqtt_port)


async def resume_print(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                        mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    return await _send_print_command(host=host, serial=serial, password=password,
                                      known_fingerprint=known_fingerprint, command="resume", mqtt_port=mqtt_port)


async def stop_print(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                      mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    return await _send_print_command(host=host, serial=serial, password=password,
                                      known_fingerprint=known_fingerprint, command="stop", mqtt_port=mqtt_port)


async def set_speed(*, host: str, serial: str, password: str, known_fingerprint: str | None, level: int,
                     mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    """Geschwindigkeitsstufe 1..4 (leise/normal/sport/turbo); alles andere wird nicht gesendet."""
    if isinstance(level, bool) or level not in SPEED_LEVELS:
        raise Bild3dError("bild3d_printer_bad_input", "Stufe muss 1..4 sein")
    return await _send_print_command(host=host, serial=serial, password=password, known_fingerprint=known_fingerprint,
                                      command="print_speed", param={"param": str(level)}, mqtt_port=mqtt_port)


async def set_light(*, host: str, serial: str, password: str, known_fingerprint: str | None, on: bool,
                     mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    """Kammerlicht an/aus (`system.ledctrl`, Felder wie am echten H3C geschaltet)."""
    if not isinstance(on, bool):
        raise Bild3dError("bild3d_printer_bad_input", "on muss true/false sein")
    return await _send_system_command(
        host=host, serial=serial, password=password, known_fingerprint=known_fingerprint, mqtt_port=mqtt_port,
        body={"command": "ledctrl", "led_node": "chamber_light", "led_mode": "on" if on else "off",
              "led_on_time": 500, "led_off_time": 500, "loop_times": 0, "interval_time": 0})
