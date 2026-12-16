"""Meldungen des Druckers an die Vitrine (Etappe 1, P5; Till 16.12.2026: nur Vitrine, kein Discord, keine Mail).

Der Poller ruft `check()` nach jeder erfolgreichen Abfrage auf. Gemeldet wird je Drucker genau einmal:
- Übergang nach `FINISH` → „Drucker: <Auftrag> fertig“ (success),
- Übergang nach `FAILED` oder `print_error 0300_400C` → „… abgebrochen“ (warning), sonst „… fehlgeschlagen“ (error),
- jeder **neue** HMS-/`print_error`-Code mit deutschem Text aus `hms.py` (dazu gehört die Spaghetti-Erkennung,
  HMS `0C00_0300_0003_0008`). Reine Zustandsmeldungen (`hms.STATUS_ONLY_HMS`) filtert schon `summary`.

Der zuletzt gemeldete Stand (Zustand, Auftrag, offene Codes) steht in `module_bild3d_printers.notified_json`
(Migration 004) und wird VOR dem Senden gespeichert: lieber eine Karte verlieren als doppelt zeigen. Beim ersten
Blick auf einen Drucker (frisch angelegt, Spalte leer) wird nur der Stand gemerkt, nichts gemeldet -- ein Druck, der
schon vor Stunden fertig war, erscheint so nach einem Update nicht als neue Karte.

Die Karte geht über `renderer.inbox.post` des Moduls `vitrine` (Dateien unter `<data_dir>/vitrine/inbox`). Ist die
Vitrine nicht installiert, wird nichts gemeldet (ein Hinweis im Log, kein Fehler im Poller). Seriennummer, IP und
Zugangscode stehen nie im Text -- nur Druckername, Auftragsname und der Text zum Fehlercode.
"""
from __future__ import annotations

import json
import logging
from typing import Any

from . import hms, store, summary

logger = logging.getLogger(__name__)

SOURCE = "bild3d"
CANCELLED_CODE = hms.print_error_code(hms.CANCELLED_ERROR)          # „0300_400C“
_LOUD = ("fatal", "serious")
_warned_missing_vitrine = False


def _job(s: dict) -> str:
    return str(s.get("subtask_name") or "").strip()


def _who(name: str, job: str) -> str:
    return f"Drucker: {job}" if job else f"Drucker {name}:"


def _codes(s: dict) -> dict[str, tuple[str, str]]:
    """Offene Codes → (Text, Schwere). `print_error` zählt als „serious“, der Abbruch-Code als eigener Fall."""
    out: dict[str, tuple[str, str]] = {}
    err = s.get("print_error")
    if isinstance(err, dict) and err.get("code"):
        out[err["code"]] = (err.get("text") or "", "serious")
    for h in s.get("hms") or []:
        out[h["code"]] = (h.get("text") or "", h.get("severity") or "unknown")
    return out


def decide(prev: dict | None, raw: dict, *, name: str, model: str = "") -> tuple[list[dict], dict]:
    """Reine Logik: (Karten, neuer gemerkter Stand). Karte = {"text", "kind", "title"}."""
    s = summary.summarize(raw, model)
    state = str(s.get("gcode_state") or (prev or {}).get("state") or "")    # Feld fehlt → kein Scheinübergang
    job = _job(s) or (prev or {}).get("job", "")
    codes = _codes(s)
    now = {"state": state, "job": job, "codes": sorted(codes)}
    if prev is None:                                       # erster Blick: nur merken
        return [], now
    cards: list[dict] = []
    known = set(prev.get("codes") or [])
    who = _who(name, job)
    cancelled = CANCELLED_CODE in codes
    if state != prev.get("state"):
        if state == "FINISH":
            cards.append({"text": f"{who} fertig", "kind": "success"})
        elif state == "FAILED":
            if cancelled:
                if CANCELLED_CODE not in known:                # Abbruch-Code kam schon vorher → schon gemeldet
                    cards.append({"text": f"{who} abgebrochen", "kind": "warning"})
            else:
                reason = next((t for c, (t, _) in codes.items() if t and c not in known), "")
                cards.append({"text": f"{who} fehlgeschlagen" + (f" – {reason}" if reason else ""), "kind": "error"})
                known |= {c for c, (t, _) in codes.items() if t == reason and reason}
            known.add(CANCELLED_CODE)
    for code, (text, severity) in codes.items():
        if code in known:
            continue
        if code == CANCELLED_CODE:
            cards.append({"text": f"{who} abgebrochen", "kind": "warning"})
            continue
        kind = "error" if severity in _LOUD else "warning"
        cards.append({"text": f"Drucker {name}: {text or 'Meldung ' + code}", "kind": kind})
    for c in cards:
        c["title"] = f"3D-Drucker {name}"
    return cards, now


def _load(printer: dict) -> dict | None:
    raw = printer.get("notified_json")
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


def _post(text: str, kind: str, title: str) -> None:
    """Karte an die Vitrine. Eigene Funktion, damit Tests sie ersetzen können."""
    global _warned_missing_vitrine
    try:
        from hydrahive.settings import settings
        from renderer import inbox                        # aus dem Modul `vitrine` (dessen Ordner liegt im sys.path)
    except ImportError:
        if not _warned_missing_vitrine:
            logger.info("bild3d: Vitrine nicht installiert, Druckermeldungen werden nicht angezeigt")
            _warned_missing_vitrine = True
        return
    inbox.post(settings.data_dir / "vitrine", text, kind=kind, title=title, source=SOURCE)


def check(printer: dict, raw: Any) -> list[dict]:
    """Vom Poller nach jeder Abfrage aufgerufen. Gibt die gesendeten Karten zurück (für Tests/Log)."""
    if not isinstance(raw, dict):
        return []
    cards, now = decide(_load(printer), raw, name=printer.get("name") or "", model=printer.get("model") or "")
    if now != _load(printer):
        store.update(printer["id"], notified_json=json.dumps(now))
    for c in cards:
        try:
            _post(c["text"], c["kind"], c["title"])
        except Exception as exc:                              # noqa: BLE001 -- Meldung darf den Poller nie stoppen
            logger.warning("bild3d: Vitrine-Meldung für Drucker %s nicht abgelegt (%s)", printer.get("id"),
                           type(exc).__name__)
    return cards
