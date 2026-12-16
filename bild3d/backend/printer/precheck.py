"""Vor-Druck-Prüfung (Zieldokument `drucker-3d.md` §9 L1–L5, D2): passt eine `.gcode.3mf` zum Drucker, wie er JETZT ist?

Eigener Code nach dem Referenz-Werkzeug `_work/bambu/h3c/h3c.py` (`check`, `read_3mf`, `hotends`), das am echten H3C
am 16.12.2026 gemessen wurde. Feldnamen des Status nach ha-bambulab `models.py` (MIT), nur gelesen.

Aus der 3MF:
  `Metadata/slice_info.config`   `<filament id color type volume_type group_id>` (Mischfarben stehen als
                                 `<mixed_filament>` und bekommen keine Düse) und `printer_model_id`.
  `Metadata/project_settings.config`  `extruder_nozzle_volume_type` (Hotend-Typ je Platz, Index = `addr_id`).
  `Metadata/plate_1.gcode` + `.md5`   MD5 muss stimmen, sonst bricht der Drucker ab.
Aus dem Live-Status `print.device.nozzle.info[]` (L1):
  Display-Düse = `addr_id`+1; Flow aus dem 2. Zeichen des Typcodes (S Standard, H/E High Flow, T/U TPU);
  geladen, wenn `fila_id` nicht leer; Farbe `color_m[:6]`; Quelle AMS-Slot = `snow & 0xFF`, wenn `snow>>8 == 0x20`.

Regeln (jede Verletzung = Problem = rot = Start gesperrt):
  - `<filament group_id=N>` ist Werkzeug TN = Düse N+1 (L3). Diese Düse muss es geben, sie muss geladen sein, die
    geladene Farbe muss nah an der Filamentfarbe liegen (RGB-Abstand < 60) und der Hotend-Typ muss passen.
  - `extruder_nozzle_volume_type` muss je Platz dem eingebauten Hotend entsprechen (L2, sonst `0500_80D0`);
    verlangt der Slice High Flow und der Drucker hat keins, steht das ausdrücklich da.
  - `printer_model_id` muss `N10` sein (sonst „patchen“, siehe `patch_model_id`), die G-Code-MD5 muss stimmen.
`ams_mapping` = 28 + AMS-Slot je echtem Filament (L5, AMS 3H `ams_id` 32), in Filament-Reihenfolge.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import zipfile

MODEL_ID = "N10"
AMS_3H_ID = 32                 # AMS 3H: `ams_id` in ams_mapping2 und `snow >> 8` (0x20) eines davon gespeisten Hotends
AMS_BASE = 28                  # ams_mapping-Wert = 28 + Slot (Axolotl-Druck aus Bambu Studio, L5)
MAX_COLOR_DIST = 60
PLATE_GCODE = "Metadata/plate_1.gcode"
SLICE_INFO = "Metadata/slice_info.config"
PROJECT_SETTINGS = "Metadata/project_settings.config"
MAX_CONFIG_BYTES = 8 * 1024 * 1024          # Schutz gegen Zip-Bomben: Konfigurationen sind wenige KB
MAX_GCODE_BYTES = 2 * 1024 * 1024 * 1024    # G-Code wird nur gestreamt (MD5), nie ganz in den Speicher
BED_TYPES = {"P0103": "textured_plate"}     # am H3C bestätigt (Tills Textured PEI)
DEFAULT_BED = "textured_plate"

_FILAMENT = re.compile(r"<filament\s([^>]*?)/?>")
_ATTR = re.compile(r'(\w+)="([^"]*)"')
_MODEL_ID = re.compile(r'key="printer_model_id"\s+value="([^"]*)"')
_HEX6 = re.compile(r"[0-9A-Fa-f]{6}")


class BadSliceFile(ValueError):
    """Die Datei ist keine lesbare Slice-3MF (fehlende Teile, kaputtes ZIP/JSON)."""


def _flow(text: str) -> str:
    """Slice-Angabe (`Standard`, `High Flow`, `TPU285`, `TPU High Flow`) auf Standard / High Flow / TPU bringen."""
    t = (text or "").strip()
    if "TPU" in t.upper():
        return "TPU"
    if "HIGH" in t.upper():
        return "High Flow"
    return "Standard" if t.lower() == "standard" else (t or "?")


def _flow_of_type(type_code: str) -> str:
    return {"S": "Standard", "H": "High Flow", "E": "High Flow", "T": "TPU", "U": "TPU"}.get(type_code[1:2], "?")


def _color(value) -> str | None:
    text = value.lstrip("#")[:6] if isinstance(value, str) else ""
    return text.upper() if _HEX6.fullmatch(text) else None


def color_distance(a: str, b: str) -> float:
    ra = [int(a[i:i + 2], 16) for i in (0, 2, 4)]
    rb = [int(b[i:i + 2], 16) for i in (0, 2, 4)]
    return sum((x - y) ** 2 for x, y in zip(ra, rb)) ** 0.5


def _device(raw: dict) -> dict:
    p = raw.get("print", raw) if isinstance(raw, dict) else {}
    return p.get("device") if isinstance(p, dict) and isinstance(p.get("device"), dict) else {}


def hotends(raw: dict) -> list[dict]:
    """Hotend-Regal aus dem Live-Report (voller Report mit `print`-Block oder nur der Block)."""
    nozzle = _device(raw).get("nozzle")
    out = []
    for item in (nozzle.get("info") if isinstance(nozzle, dict) else None) or []:
        if not isinstance(item, dict) or not isinstance(item.get("addr_id"), int):
            continue
        type_code = str(item.get("type") or "")
        snow = item.get("snow") if isinstance(item.get("snow"), int) else 0
        loaded = bool(item.get("fila_id"))
        out.append({"nozzle": item["addr_id"] + 1, "addr_id": item["addr_id"], "type": type_code,
                    "flow": _flow_of_type(type_code), "diameter": item.get("diameter"), "loaded": loaded,
                    "color": _color(item.get("color_m")) if loaded else None,
                    "source_slot": (snow & 0xFF) if (snow >> 8) == AMS_3H_ID else None,
                    "wear": item.get("wear") if isinstance(item.get("wear"), (int, float))
                    and not isinstance(item.get("wear"), bool) else None})
    return sorted(out, key=lambda h: h["addr_id"])


def bed_type(raw: dict) -> tuple[str, str | None]:
    """(bed_type für `project_file`, Hinweis oder None) aus `device.plate.cur_id`."""
    plate = _device(raw).get("plate")
    cur = plate.get("cur_id") if isinstance(plate, dict) else None
    if cur in BED_TYPES:
        return BED_TYPES[cur], None
    return DEFAULT_BED, f"Platte {cur or 'unbekannt'} nicht bestätigt – als Textured PEI angenommen, bitte prüfen."


def _read_limited(z: zipfile.ZipFile, name: str) -> bytes:
    try:
        info = z.getinfo(name)
    except KeyError as exc:
        raise BadSliceFile(f"{name} fehlt (keine Slice-Datei aus Bambu Studio?)") from exc
    if info.file_size > MAX_CONFIG_BYTES:
        raise BadSliceFile(f"{name} ist unplausibel groß")
    return z.read(info)


def _gcode_md5_ok(z: zipfile.ZipFile) -> bool:
    want = _read_limited(z, PLATE_GCODE + ".md5").decode("ascii", errors="replace").strip()
    try:
        info = z.getinfo(PLATE_GCODE)
    except KeyError as exc:
        raise BadSliceFile(f"{PLATE_GCODE} fehlt") from exc
    if info.file_size > MAX_GCODE_BYTES:
        raise BadSliceFile("G-Code ist unplausibel groß")
    digest = hashlib.md5()                                      # noqa: S324 -- Prüfsumme des Formats, kein Schutz
    with z.open(info) as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest().upper() == want.upper()


def read_3mf(data: bytes) -> dict:
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise BadSliceFile("keine ZIP/3MF-Datei") from exc
    with z:
        slice_info = _read_limited(z, SLICE_INFO).decode("utf-8", errors="replace")
        try:
            settings = json.loads(_read_limited(z, PROJECT_SETTINGS))
        except ValueError as exc:
            raise BadSliceFile(f"{PROJECT_SETTINGS} ist kein JSON") from exc
        md5_ok = _gcode_md5_ok(z)
    filaments = [dict(_ATTR.findall(m)) for m in _FILAMENT.findall(slice_info)]
    model = _MODEL_ID.search(slice_info)
    volume_types = settings.get("extruder_nozzle_volume_type") if isinstance(settings, dict) else None
    return {"filaments": filaments, "model_id": model.group(1) if model else None, "md5_ok": md5_ok,
            "volume_types": [str(v) for v in volume_types] if isinstance(volume_types, list) else []}


def _check_filament(f: dict, by_addr: dict, problems: list[str]) -> dict:
    fid = f.get("id", "?")
    color = _color(f.get("color"))
    try:
        group = int(f.get("group_id", ""))
    except ValueError:
        group = None
    row = {"id": fid, "color": f"#{color}" if color else f.get("color"), "type": f.get("type"),
           "nozzle": group + 1 if group is not None else None, "loaded_color": None, "source_slot": None, "ok": False}
    label = f"Filament {fid} ({row['color']})"
    hotend = by_addr.get(group) if group is not None else None
    if hotend is None:
        problems.append(f"{label}: Düse {row['nozzle'] or '?'} gibt es am Drucker nicht")
        return row
    row["source_slot"] = hotend["source_slot"]
    if not hotend["loaded"]:
        problems.append(f"{label} → Düse {row['nozzle']}: LEER")
        return row
    row["loaded_color"] = f"#{hotend['color']}" if hotend["color"] else None
    ok = True
    if not color or not hotend["color"] or color_distance(color, hotend["color"]) >= MAX_COLOR_DIST:
        problems.append(f"{label} → Düse {row['nozzle']}: geladen ist {row['loaded_color'] or 'unbekannte Farbe'}")
        ok = False
    want_flow = _flow(f.get("volume_type", "Standard"))
    if want_flow != hotend["flow"]:
        problems.append(f"{label} will {want_flow}, Düse {row['nozzle']} ist {hotend['flow']} ({hotend['type']})")
        ok = False
    if hotend["source_slot"] is None:
        problems.append(f"{label} → Düse {row['nozzle']}: Quelle ist kein AMS-3H-Slot, ams_mapping unbekannt")
        ok = False
    row["ok"] = ok
    return row


def _hotend_problems(info: dict, nozzles: list[dict], problems: list[str], notes: list[str]) -> None:
    by_addr = {h["addr_id"]: h for h in nozzles}
    want = [_flow(v) for v in info["volume_types"]]
    if "High Flow" in want and "High Flow" not in {h["flow"] for h in nozzles}:
        problems.append("Slice verlangt High-Flow-Hotends, der Drucker hat keins (Abbruch 0500_80D0)")
    for addr, flow in enumerate(want):
        hotend = by_addr.get(addr)
        if hotend is not None and flow != hotend["flow"]:
            problems.append(f"Hotend-Typ Platz {addr + 1}: Slice {info['volume_types'][addr]}, "
                            f"Drucker {hotend['type']} ({hotend['flow']})")
    if want and len(want) != len(nozzles):
        notes.append(f"Slice nennt {len(want)} Hotend-Plätze, der Drucker meldet {len(nozzles)}")


def _filament_order(f: dict) -> int:
    return int(f["id"]) if str(f.get("id", "")).isdigit() else 0


def check(info: dict, raw: dict) -> dict:
    """Prüft eine gelesene 3MF (`read_3mf`) gegen den Live-Report. `ok` nur ohne ein einziges Problem."""
    problems: list[str] = []
    notes: list[str] = []
    if info["model_id"] != MODEL_ID:
        problems.append(f"printer_model_id ist {info['model_id']!r}, muss {MODEL_ID} sein – Datei patchen "
                        "(printer_precheck mit patch=true)")
    if not info["md5_ok"]:
        problems.append("G-Code-MD5 stimmt nicht (Datei beschädigt oder verändert)")
    nozzles = hotends(raw)
    if not nozzles:
        problems.append("Drucker meldet keine Hotends (print.device.nozzle.info fehlt)")
    _hotend_problems(info, nozzles, problems, notes)
    if not info["filaments"]:
        problems.append("Die Datei nennt keine Filamente")
    by_addr = {h["addr_id"]: h for h in nozzles}
    filaments = [_check_filament(f, by_addr, problems) for f in sorted(info["filaments"], key=_filament_order)]
    slots = [f["source_slot"] for f in filaments]
    complete = bool(slots) and all(s is not None for s in slots)
    bed, bed_note = bed_type(raw)
    if bed_note:
        notes.append(bed_note)
    return {"ok": not problems, "problems": problems, "notes": notes, "filaments": filaments,
            "ams_mapping": [AMS_BASE + s for s in slots] if complete else [],
            "ams_mapping2": [{"ams_id": AMS_3H_ID, "slot_id": s} for s in slots] if complete else [],
            "bed_type": bed, "printer_model_id": info["model_id"], "md5_ok": info["md5_ok"], "hotends": nozzles}


def check_bytes(data: bytes, raw: dict) -> dict:
    try:
        info = read_3mf(data)
    except BadSliceFile as exc:
        return {"ok": False, "problems": [str(exc)], "notes": [], "filaments": [], "ams_mapping": [],
                "ams_mapping2": [], "bed_type": bed_type(raw)[0], "printer_model_id": None, "md5_ok": False,
                "hotends": hotends(raw)}
    return check(info, raw)


def check_file(path, raw: dict) -> dict:
    with open(path, "rb") as handle:
        return check_bytes(handle.read(), raw)


def patch_model_id(data: bytes) -> bytes:
    """Setzt `printer_model_id` in `slice_info.config` auf N10 (wie die Bambu-Studio-GUI, L12); alle anderen Teile
    bleiben Byte für Byte, die G-Code-MD5 bleibt gültig. Fehlt der Eintrag, kommt er an den Anfang von `<plate>`."""
    try:
        src = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise BadSliceFile("keine ZIP/3MF-Datei") from exc
    out = io.BytesIO()
    with src, zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as dst:
        for item in src.infolist():
            if item.file_size > MAX_GCODE_BYTES:
                raise BadSliceFile(f"{item.filename} ist unplausibel groß")
            body = _read_limited(src, item.filename) if item.filename == SLICE_INFO else src.read(item)
            if item.filename == SLICE_INFO:
                if b'key="printer_model_id"' in body:
                    body = re.sub(rb'(key="printer_model_id"\s+value=")[^"]*(")',
                                  rb"\g<1>" + MODEL_ID.encode() + rb"\g<2>", body)
                else:
                    body = body.replace(b"<plate>", b'<plate>\n    <metadata key="printer_model_id" value="'
                                        + MODEL_ID.encode() + b'"/>', 1)
            dst.writestr(item, body)
    return out.getvalue()
