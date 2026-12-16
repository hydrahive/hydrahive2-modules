"""Periodischer Status-Poller (per `ctx.register_job`, Standard alle 30 s).

Fragt jeden angelegten Drucker einmal je Lauf ab und legt den Rohstatus in `last_status_json`/`last_seen_at`
ab. Fehler je Drucker werden zurückhaltend geloggt (kein Zugangscode, keine rohen Fehlertexte vom Drucker) und
beenden nicht den Lauf -- ein kaputter Drucker darf die anderen nicht aufhalten. Läuft kein Drucker, kehrt der
Tick sofort zurück (kein unnötiger Aufwand). Nach jeder Abfrage prüft `notify.check`, ob eine Vitrine-Karte fällig
ist (Druckende, Abbruch, neuer Fehler/HMS).
"""
from __future__ import annotations

import asyncio
import json
import logging

from .. import clock
from ..errors import Bild3dError
from . import client, credentials, notify, store

logger = logging.getLogger(__name__)

POLL_INTERVAL_SECONDS = 30.0
POLL_CALL_TIMEOUT_S = 20.0


async def _poll_one(printer: dict) -> None:
    pid = printer["id"]
    code = credentials.get_access_code(printer["owner_username"], pid)
    if not code:
        logger.warning("bild3d: Drucker %s hat keinen Zugangscode gespeichert, überspringe", pid)
        return
    try:
        raw, fingerprint = await asyncio.wait_for(
            client.fetch_status(host=printer["host"], serial=printer["serial"], password=code,
                                 known_fingerprint=printer["cert_fingerprint"]),
            timeout=POLL_CALL_TIMEOUT_S)
    except Bild3dError as exc:
        logger.warning("bild3d: Status von Drucker %s fehlgeschlagen (%s)", pid, exc.code)
        return
    except Exception as exc:                                        # noqa: BLE001 -- ein Drucker darf nie den Job stoppen
        logger.warning("bild3d: Status von Drucker %s fehlgeschlagen (%s)", pid, type(exc).__name__)
        return
    fields = {"last_status_json": json.dumps(raw)[:200_000], "last_seen_at": clock.now()}
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        fields["cert_fingerprint"] = fingerprint
    store.update(pid, **fields)
    try:
        notify.check(printer, raw)
    except Exception as exc:                                        # noqa: BLE001 -- Meldungen nie wichtiger als der Status
        logger.warning("bild3d: Meldungen für Drucker %s fehlgeschlagen (%s)", pid, type(exc).__name__)


async def tick() -> None:
    printers = store.list_all()
    if not printers:
        return
    await asyncio.gather(*(_poll_one(p) for p in printers), return_exceptions=False)
