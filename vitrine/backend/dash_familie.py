"""Bereich „Familie“ der Statuszentrale (Familie Etappe 2a): Termine von heute und morgen, nur Sichtbarkeit „Alle“.

Die Vitrine liest die Wand-Funktion des Familie-Moduls (`familie/backend/wall.py`) über das geladene Modul. Der Kern-Loader
registriert jedes Modul als `hhmod_<id>` in `sys.modules` (hydrahive/modules/loader.py `_import_backend`); Familie heißt dort
`hhmod_familie`. Ist es nicht geladen (nicht installiert, abgeschaltet, Fehler), ist der Bereich `None` und die Seite lässt ihn weg.

Bewusste Ausnahme von „Familie liefert nur bei entsperrtem Vault“ (Till, 29.11.2026): Die Statuszentrale läuft ohne Anmeldung
(Kiosk-Schlüssel, nur 127.0.0.1), und die Termine sind ohnehin für alle in der Familie freigegeben. Die Ausnahme gilt nur hier.

Gezeigt wird nur: Uhrzeit oder ganztägig, Titel, Farben der beteiligten Personen. Die Felder werden hier noch einmal fest
ausgewählt (zweite Sicherung neben `wall.py`): Was nicht in der Liste steht, kommt nie auf die Seite. Schwärzen macht dash_data.
"""
from __future__ import annotations

import importlib
import re
import sys
from typing import Any

MODULE = "hhmod_familie"
MAX_PER_DAY, TITLE_MAX = 8, 60
_HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
_TIME = re.compile(r"^\d{2}:\d{2}$")


def _wall():
    """`wall_today` des geladenen Familie-Moduls, sonst None."""
    if sys.modules.get(MODULE) is None:
        return None
    return getattr(importlib.import_module(f"{MODULE}.wall"), "wall_today", None)


def _title(value: Any) -> str:
    text = " ".join(str(value or "").split())
    return text if len(text) <= TITLE_MAX else text[: TITLE_MAX - 1].rstrip() + "…"


def _item(raw: Any) -> dict | None:
    if not isinstance(raw, dict):
        return None
    all_day = bool(raw.get("all_day"))
    time = raw.get("time")
    colors = [c for c in (raw.get("colors") or []) if isinstance(c, str) and _HEX.fullmatch(c)][:6]
    return {"all_day": all_day or not (isinstance(time, str) and _TIME.fullmatch(time)),
            "time": None if all_day or not (isinstance(time, str) and _TIME.fullmatch(time)) else time,
            "title": _title(raw.get("title")), "colors": colors}


def _day(items: Any) -> list[dict]:
    out = [i for i in (_item(x) for x in (items if isinstance(items, list) else [])) if i is not None]
    return out[:MAX_PER_DAY]


def familie() -> dict | None:
    wall = _wall()
    if wall is None:
        return None
    raw = wall()
    more = raw.get("more") if isinstance(raw.get("more"), dict) else {}
    return {"today": _day(raw.get("today")), "tomorrow": _day(raw.get("tomorrow")),
            "more": {k: max(0, int(more.get(k) or 0)) for k in ("today", "tomorrow")}}
