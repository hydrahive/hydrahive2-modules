"""Status-Zusammenfassung eines Bambu-Reports: nur Felder, die am echten H3C (16.12.2026) gemessen wurden.

Feldorte (Herkunft: Report des H3C, Deutung wie pybambu aus ha-bambulab `models.py`, MIT – nachgebaut, nicht kopiert):
- Kammer: `device.ctc.info.temp` (unteres Wort = Ist, oberes Wort = Ziel); ältere Firmware: `chamber_temper`.
- Platte: `device.plate.cur_id` (z. B. `P0103`), Name nur für am Gerät bestätigte Kennungen.
- Licht: `lights_report[] {node, mode}`.
- AMS: `ams.ams[].tray[]` – leerer Slot hat nur `id`/`state`; `tray_color` ist `RRGGBBAA`.
  Aktiver Slot: `device.extruder.info[aktiv].snow` = Einheit << 8 | Slot (H3C: 8200 = Einheit 32, Slot 8);
  ohne diese Angabe `ams.tray_now` (255 = keiner, 254 = externe Spule).
- Fehler: `print_error` und `hms[] {attr, code}` mit deutschem Text aus `hms.py`; reine Zustandsmeldungen
  (`hms.STATUS_ONLY_HMS`) werden weggelassen.
- Hotend-Regal (D5): `device.nozzle.info[]` über `precheck.hotends` (Display-Düse = `addr_id`+1, Typ, Flow, Farbe,
  geladen, Quelle AMS-Slot, Verschleiß).
- Phase (D5): `stg_cur` → deutscher Text aus `stages.py` (pybambu `CURRENT_STAGE_IDS`, MIT); Leerlauf/unbekannt → None.

Alles ist defensiv: ein kaputtes Feld fällt weg, es bricht nie die ganze Zusammenfassung.
"""
from __future__ import annotations

from . import hms, precheck, stages

BASE_KEYS = ("nozzle_temper", "nozzle_target_temper", "bed_temper", "bed_target_temper", "mc_percent",
             "mc_remaining_time", "gcode_state", "gcode_file", "subtask_name", "layer_num", "total_layer_num", "spd_lvl")
#: Plattenkennungen, deren Name am echten Gerät bestätigt ist (Till, H3C, 16.12.2026). Unbekannte: nur die Kennung.
PLATE_NAMES = {"P0103": "Textured PEI"}
NO_TRAY = (254, 255)


def _dict(value) -> dict:
    return value if isinstance(value, dict) else {}


def _list(value) -> list:
    return value if isinstance(value, list) else []


def _int(value) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError, OverflowError):            # OverflowError: int(float('inf'))
        return None


def _chamber(report: dict, out: dict) -> None:
    packed = _int(_dict(_dict(_dict(report.get("device")).get("ctc")).get("info")).get("temp"))
    if packed is not None:
        out["chamber_temper"] = packed & 0xFFFF
        if packed >> 16:
            out["chamber_target_temper"] = (packed >> 16) & 0xFFFF
    elif isinstance(report.get("chamber_temper"), (int, float)):
        out["chamber_temper"] = report["chamber_temper"]


def _plate(report: dict, out: dict) -> None:
    cur = _dict(_dict(report.get("device")).get("plate")).get("cur_id")
    if isinstance(cur, str) and cur:
        out["plate"] = {"id": cur, "name": PLATE_NAMES.get(cur)}


def _lights(report: dict) -> dict:
    lights = {}
    for item in _list(report.get("lights_report")):
        node, mode = _dict(item).get("node"), _dict(item).get("mode")
        if isinstance(node, str) and isinstance(mode, str):
            lights[node] = mode
    return lights


def _print_error(report: dict, model: str) -> dict | None:
    value = _int(report.get("print_error"))
    if not value:
        return None
    return {"code": hms.print_error_code(value), "text": hms.print_error_text(value, model)}


def _hms(report: dict, model: str) -> list[dict]:
    found = []
    for item in _list(report.get("hms")):
        attr, code = _int(_dict(item).get("attr")), _int(_dict(item).get("code"))
        if attr is None or code is None:
            continue
        key = hms.hms_code(attr, code)
        if key in hms.STATUS_ONLY_HMS:
            continue
        found.append({"code": key, "text": hms.hms_text(attr, code, model), "severity": hms.hms_severity(code)})
    return found


def _active_slot(report: dict, units: list) -> tuple[str, int] | None:
    """(Einheit-ID, Slot) der Spule, die gerade in der Düse steckt, oder None."""
    extruder = _dict(_dict(report.get("device")).get("extruder"))
    infos = _list(extruder.get("info"))
    if infos:
        state = _int(extruder.get("state")) or 0
        index = (state >> 4) & 0xF
        info = next((_dict(i) for i in infos if _int(_dict(i).get("id")) == index), _dict(infos[0]))
        snow = _int(info.get("snow"))
        if snow is not None:
            if snow == 0xFFFF or (snow >> 8) in NO_TRAY:
                return None
            return str(snow >> 8), snow & 0xFF
    now = _int(_dict(report.get("ams")).get("tray_now"))
    if now is None or now in NO_TRAY:
        return None
    ids = [str(_dict(u).get("id")) for u in units]
    if str(now >> 2) in ids:                                   # klassisches AMS: 4 Slots je Einheit
        return str(now >> 2), now & 3
    if len(ids) == 1:                                          # eine Einheit mit mehr Slots (H3C: AMS 3H, 9 Slots)
        return ids[0], now
    return None


def _color(value) -> str | None:
    if isinstance(value, str) and len(value) >= 6 and all(c in "0123456789abcdefABCDEF" for c in value[:6]):
        return "#" + value[:6].upper()
    return None


def _ams(report: dict) -> list[dict]:
    units = [u for u in _list(_dict(report.get("ams")).get("ams")) if isinstance(u, dict)]
    active = _active_slot(report, units)
    slots = []
    for unit in units:
        unit_id = str(unit.get("id"))
        for tray in _list(unit.get("tray")):
            if not isinstance(tray, dict):
                continue
            slot = _int(tray.get("id"))
            if slot is None:
                continue
            material = tray.get("tray_type") or None
            remain = _int(tray.get("remain"))
            slots.append({
                "unit": unit_id, "slot": slot, "empty": material is None,
                "material": material, "name": tray.get("tray_sub_brands") or None,
                "color": _color(tray.get("tray_color")) if material else None,
                "remain": remain if material and remain is not None and remain >= 0 else None,
                "active": active == (unit_id, slot),
            })
    return slots


def _hotends(report: dict) -> list[dict]:
    try:
        return [{"nozzle": h["nozzle"], "type": h["type"] or None, "flow": h["flow"], "loaded": h["loaded"],
                 "color": "#" + h["color"] if h["color"] else None, "source_slot": h["source_slot"],
                 "wear": h.get("wear")} for h in precheck.hotends(report)]
    except (TypeError, ValueError, KeyError, AttributeError):   # kaputtes Feld bricht nie die ganze Zusammenfassung
        return []


def summarize(raw: dict, model: str = "") -> dict:
    report = raw.get("print", raw) if isinstance(raw, dict) else {}
    report = _dict(report)
    out = {k: report[k] for k in BASE_KEYS if k in report}
    _chamber(report, out)
    _plate(report, out)
    out["ams"] = _ams(report)
    out["hms"] = _hms(report, model)
    out["print_error"] = _print_error(report, model)
    out["lights"] = _lights(report)
    out["hotends"] = _hotends(report)
    out["stage_id"] = _int(report.get("stg_cur"))
    out["stage"] = stages.stage_text(report.get("stg_cur"))
    return out
