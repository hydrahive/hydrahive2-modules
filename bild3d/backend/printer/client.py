"""Hoher Client: Status abfragen (`pushall`) und Druckbefehle (`print.project_file`, `pause`/`resume`/`stop`).

Befehls-JSON nach OpenBambuAPI (`mqtt.md`, Context7 `/doridian/openbambuapi`, nachgeschlagen 03.12.2026):
  pushing.pushall       -> Status, Report enthält den vollen `print`-Block (X1-Serie; P1 nur Deltas).
  print.project_file    -> Druckstart von einer schon hochgeladenen Datei (`url: ftp:///<name>`).
  print.pause / .resume / .stop -> ohne Parameter.

Status-Feldnamen werden NICHT geraten: `raw` enthält den vollen Report, `summary` nur die belegten Felder
(nozzle_temper, bed_temper, mc_percent, gcode_state, ams). H3C-Felder (9-Werkzeug-Wechsler) sind in OpenBambuAPI
NICHT einzeln dokumentiert -- alles, was im Report sonst noch steht, bleibt in `raw` und wird nicht entfernt.

`mqtt_port` ist nur für Tests gedacht (Fake-Gerät auf einem freien Port statt 8883); in Betrieb bleibt es beim
Standard.
"""
from __future__ import annotations

import json
import logging

from ..errors import Bild3dError
from . import mqtt

logger = logging.getLogger(__name__)

PUSHALL_SEQ = "0"
_SUMMARY_KEYS = ("nozzle_temper", "nozzle_target_temper", "bed_temper", "bed_target_temper",
                  "mc_percent", "mc_remaining_time", "gcode_state", "gcode_file", "layer_num",
                  "total_layer_num")


def _bad(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_printer_protocol_error", detail)


def _parse_report(payload: bytes) -> dict:
    try:
        data = json.loads(payload.decode("utf-8", errors="strict"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise _bad("Report ist kein gültiges JSON") from exc
    if not isinstance(data, dict):
        raise _bad("Report hat kein Objekt als Wurzel")
    return data


def summarize(raw: dict) -> dict:
    """Nur die belegten Felder (siehe Modul-Docstring); `ams` wird unverändert durchgereicht (auch H3C-Felder,
    die OpenBambuAPI nicht einzeln dokumentiert -- nicht wegfiltern, siehe Auftrag)."""
    report = raw.get("print", raw) if isinstance(raw, dict) else {}
    if not isinstance(report, dict):
        report = {}
    summary = {k: report[k] for k in _SUMMARY_KEYS if k in report}
    if "ams" in report:
        summary["ams"] = report["ams"]
    return summary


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


async def start_print(*, host: str, serial: str, password: str, known_fingerprint: str | None,
                       remote_file: str, plate_gcode: str, use_ams: bool = False,
                       mqtt_port: int = mqtt.MQTT_PORT) -> str | None:
    """`print.project_file`: druckt eine zuvor per FTPS hochgeladene Datei. `remote_file` ist der Name auf dem
    Drucker (ohne Pfad, siehe `ftps.upload`), `plate_gcode` z. B. `Metadata/plate_1.gcode`."""
    return await _send_print_command(
        host=host, serial=serial, password=password, known_fingerprint=known_fingerprint,
        command="project_file", mqtt_port=mqtt_port,
        param={"param": plate_gcode, "project_id": "0", "profile_id": "0", "task_id": "0", "subtask_id": "0",
               "subtask_name": "", "file": "", "url": f"ftp:///{remote_file}", "md5": "",
               "timelapse": False, "bed_type": "auto", "bed_levelling": True, "flow_cali": True,
               "vibration_cali": True, "layer_inspect": True, "ams_mapping": "", "use_ams": use_ams})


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
