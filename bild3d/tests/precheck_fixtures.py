"""Kleine Fixtures für die Vor-Druck-Prüfung (D2): winzige `.gcode.3mf` aus echten Ausschnitten.

`data/precheck/rot_outMC4_*` und `gruen_outMC5_*`: `slice_info.config` (nur Modell-ID, Filamente, Mischfarben,
Düsen) und `project_settings.config` (nur Hotend-Typen, Düsenkarte) aus `_work/bambu/slicer/outMC4` bzw. `outMC5`
(Hydra bunt, 16.12.2026). outMC4 hat Tills Fehler (Düsen 2/4 leer), outMC5 ist die korrigierte Fassung.
`data/precheck/h3c_nozzles.json`: `device.nozzle` + `device.plate` aus `_work/bambu/report.json` (pushall am echten H3C).
Der G-Code ist ein kurzer Ersatz mit passender MD5 -- die Prüfung liest ihn nur für die Prüfsumme.
"""
from __future__ import annotations

import copy
import hashlib
import io
import json
import zipfile
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data" / "precheck"
GCODE = b"; HEADER_BLOCK_START\n; machine: H3C start\nG28\nM620.6 I0 H6\nT6\nG1 X10 Y10\n; end\n"


def report() -> dict:
    """Frischer Live-Report (Kopie, darf im Test verändert werden)."""
    data = json.loads((DATA / "h3c_nozzles.json").read_text(encoding="utf-8"))
    data.pop("_quelle", None)
    return copy.deepcopy(data)


def slice_3mf(which: str = "gruen", *, model_id: str | None = "N10", md5: str | None = None,
              gcode: bytes = GCODE) -> bytes:
    """`which`: `gruen` (outMC5) oder `rot` (outMC4). `model_id=None` entfernt den Eintrag, sonst wird er gesetzt."""
    prefix = {"gruen": "gruen_outMC5", "rot": "rot_outMC4"}[which]
    info = (DATA / f"{prefix}_slice_info.config").read_text(encoding="utf-8")
    line = '    <metadata key="printer_model_id" value="N10"/>\n'
    info = info.replace(line, "" if model_id is None else line.replace("N10", model_id))
    settings = (DATA / f"{prefix}_project_settings.config").read_bytes()
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("Metadata/slice_info.config", info)
        z.writestr("Metadata/project_settings.config", settings)
        z.writestr("Metadata/plate_1.gcode", gcode)
        z.writestr("Metadata/plate_1.gcode.md5", md5 if md5 is not None else hashlib.md5(gcode).hexdigest().upper())
    return out.getvalue()
