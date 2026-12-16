"""Deutsche Texte zu HMS-Meldungen und `print_error`-Codes der Bambu-Drucker.

Quelle der Texte: `data/hms_de.json.gz` aus ha-bambulab (MIT, Herkunft in `data/README.md`). Die Code-Bildung
(`attr`/`code` → `0300_0100_0001_0007`, `print_error` → `0300_400C`) folgt pybambu (`models.py` HMSNotification,
PrintError) – nachgebaut, nicht kopiert. Unbekannte Codes bekommen keinen erfundenen Text, sondern `None`.
"""
from __future__ import annotations

import functools
import gzip
import json
from pathlib import Path

DATA_FILE = Path(__file__).resolve().parent / "data" / "hms_de.json.gz"

#: `print_error`, den der Drucker beim Abbrechen durch den Nutzer kurz meldet („Die Aufgabe wurde abgebrochen.“).
CANCELLED_ERROR = 0x0300400C
#: HMS-Meldungen, die nur Zustände sind, keine Fehler (pybambu `HMS_STATUS_CODES`).
STATUS_ONLY_HMS = frozenset({"0C00_0300_0003_000B"})          # „Überprüfung der ersten Schicht …“
SEVERITY = {1: "fatal", 2: "serious", 3: "common", 4: "info"}


@functools.lru_cache(maxsize=1)
def _table() -> dict:
    try:
        with gzip.open(DATA_FILE, "rt", encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _pick(kind: str, key: str, model: str) -> str | None:
    entry = _table().get(kind, {}).get(key)
    if not isinstance(entry, dict):
        return None
    for text, models in entry.items():               # zuerst ein Text genau für dieses Modell
        if model and model in (models or []):
            return text
    for text, models in entry.items():               # sonst der allgemeine
        if not models:
            return text
    return None


def print_error_code(value: int) -> str:
    """50348044 → `0300_400C` (8 Hex-Stellen, Mitte mit `_`)."""
    h = f"{int(value) & 0xFFFFFFFF:08X}"
    return f"{h[:4]}_{h[4:]}"


def print_error_text(value: int, model: str = "") -> str | None:
    return _pick("device_error", print_error_code(value).replace("_", ""), model) if value else None


def hms_code(attr: int, code: int) -> str:
    """attr=0x03000100, code=0x00010007 → `0300_0100_0001_0007`."""
    a, c = int(attr) & 0xFFFFFFFF, int(code) & 0xFFFFFFFF
    return f"{a >> 16:04X}_{a & 0xFFFF:04X}_{c >> 16:04X}_{c & 0xFFFF:04X}"


def hms_text(attr: int, code: int, model: str = "") -> str | None:
    return _pick("device_hms", hms_code(attr, code).replace("_", ""), model)


def hms_severity(code: int) -> str:
    return SEVERITY.get((int(code) & 0xFFFFFFFF) >> 16, "unknown")
