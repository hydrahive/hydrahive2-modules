"""Abo-Kalender: eine geteilte iCal-Adresse (Google „geheime Adresse im iCal-Format“, Apple „öffentlicher Kalender“)
abholen und nur lesend anzeigen. Es wird nichts gesendet, es gibt keine Zugangsdaten außer der Adresse selbst.

Sicherheit (Regeln aus „Fremde .ics-Dateien sicher einlesen“):
- Regel 1: Abruf mit `safe_async_client` (prüft den Host, pinnt die Verbindung an die geprüfte IP, keine automatischen
  Weiterleitungen), Antwort wird gestreamt und bei mehr als 5 MB abgebrochen – nie erst gepuffert. Gezählt werden die
  entpackten Bytes (Schutz vor gzip-Bomben).
- Regel 2: HTTP-Zeitlimit je Verbindung plus Gesamtfrist; Parsen in `asyncio.to_thread` unter `wait_for`.
- Weiterleitungen folgen wir von Hand, höchstens 3, nur nach https, und jeder Sprung geht erneut durch
  `safe_async_client` (Redirect auf eine interne Adresse wird so abgelehnt).
- Regel 10: Abo-Termine gehören `abo:<kalender_id>`, sind für alle sichtbar und nur lesend; Abgleich nur über UID.
- Scheitert das Holen oder Parsen der ganzen Quelle, bleibt der alte Stand unverändert (nichts wird gelöscht);
  der Fehlercode steht am Kalender (`last_error`). Termine, deren UID in einer gültigen Quelle nicht mehr vorkommt,
  werden entfernt.
"""
from __future__ import annotations

import asyncio
import logging
import urllib.parse
from datetime import datetime, timezone

import httpx
from fastapi import HTTPException, status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.db.connection import db
from hydrahive.net.ssrf import SsrfBlocked, safe_async_client

from . import ics_import, ics_parse
from .abo_url import normalize_url
from .access import require_admin
from .ics_parse import IcsError
from .timeutil import family_tzid

log = logging.getLogger(__name__)

HTTP_TIMEOUT = 15.0            # je Verbindung/Lesen
TOTAL_SECONDS = 45.0           # Gesamtfrist für Holen inkl. Weiterleitungen
MAX_REDIRECTS = 3
INTERVAL_SECONDS = 30 * 60
_RUNNING: set[int] = set()
_HEADERS = {"Accept": "text/calendar, text/plain;q=0.5, */*;q=0.1", "User-Agent": "HydraHive-Familie/1"}


class FetchError(Exception):
    """Holen der Quelle gescheitert; `code` ist ein fester Fehlercode (steht am Kalender)."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


async def _get_once(url: str) -> tuple[bytes | None, str | None]:
    """Eine Anfrage; (Inhalt, None) oder (None, Weiterleitungsziel). Der Client prüft Host und pinnt die IP."""
    try:
        client = safe_async_client(url, timeout=HTTP_TIMEOUT)
    except SsrfBlocked as e:
        raise FetchError("url_blocked") from e
    async with client:
        try:
            async with client.stream("GET", url, headers=_HEADERS) as resp:
                if resp.status_code in (301, 302, 303, 307, 308):
                    target = resp.headers.get("location")
                    if not target:
                        raise FetchError("redirect_invalid")
                    return None, urllib.parse.urljoin(url, target)
                if resp.status_code != 200:
                    raise FetchError(f"http_{resp.status_code}")
                declared = resp.headers.get("content-length", "")
                if declared.isdigit() and int(declared) > ics_parse.MAX_BYTES:
                    raise FetchError("too_large")
                data = bytearray()
                async for chunk in resp.aiter_bytes():           # Regel 1: abbrechen, nicht erst puffern
                    data.extend(chunk)
                    if len(data) > ics_parse.MAX_BYTES:
                        raise FetchError("too_large")
                return bytes(data), None
        except (httpx.TimeoutException, asyncio.TimeoutError):
            raise FetchError("timeout") from None
        except httpx.HTTPError:
            raise FetchError("network_error") from None


async def _download(url: str) -> bytes:
    for _ in range(MAX_REDIRECTS + 1):
        data, target = await _get_once(url)
        if data is not None:
            return data
        parsed = urllib.parse.urlparse(target or "")
        if parsed.scheme.lower() != "https" or parsed.username or parsed.password:
            raise FetchError("redirect_not_https")
        try:                                     # gleiche Regeln wie beim Speichern: Länge, Port, Host (Review d09d1415)
            url = normalize_url(target or "")
        except HTTPException as e:
            code = e.detail.get("code") if isinstance(e.detail, dict) else None
            raise FetchError("url_blocked" if code == "url_blocked" else "redirect_invalid") from None
    raise FetchError("too_many_redirects")


async def fetch_ics(url: str) -> bytes:
    try:
        return await asyncio.wait_for(_download(url), TOTAL_SECONDS)
    except asyncio.TimeoutError:
        raise FetchError("timeout") from None


EMPTY_SOURCE = "empty_source"


def _is_empty(parsed) -> bool:
    """Die Quelle liefert keine einzige lesbare Termin-Kennung und nichts Abgesagtes: verdächtig leer.

    Auch ein Feed, der nur kaputte Termine OHNE UID enthält, zählt so (Review 1136527c): Ohne gelesene UID kann der
    Abgleich nicht wissen, was verschwunden ist, und würde sonst den ganzen Bestand löschen. Abgesagte Termine laufen über
    `skipped` und bleiben maßgeblich."""
    return not parsed.uids and not parsed.events and not parsed.skipped


def _store(calendar_id: int, parsed) -> dict:
    """Upsert und Entfernen verschwundener UIDs in einer Transaktion.

    Ein leerer, aber gültiger Feed bei vorhandenem Bestand löscht nichts (Google liefert bei Störungen manchmal leer):
    Ergebnis `{"empty_source": True}`, der Aufrufer meldet `empty_source` am Kalender und setzt `last_fetch` nicht."""
    user = f"abo:{calendar_id}"
    with db(immediate=True) as conn:
        if _is_empty(parsed) and conn.execute(
                "SELECT COUNT(*) FROM module_familie_events WHERE calendar_id = ?", (calendar_id,)).fetchone()[0] > 0:
            return {"empty_source": True}
        counts = ics_import.import_events(conn, calendar_id, user, parsed, visibility="all")
        entfernt = 0
        for row in conn.execute("SELECT id, uid FROM module_familie_events WHERE calendar_id = ? "
                                "AND recurrence_parent_id IS NULL", (calendar_id,)).fetchall():
            if row["uid"] not in parsed.uids:                    # Regel 4: nur Textvergleich über die UID
                conn.execute("DELETE FROM module_familie_events WHERE id = ?", (row["id"],))   # Ausnahmen kaskadieren
                entfernt += 1
        counts["entfernt"] = entfernt
        return counts


def _mark(calendar_id: int, *, ok: bool, error: str | None) -> None:
    with db(immediate=True) as conn:
        if ok:
            conn.execute("UPDATE module_familie_calendars SET last_fetch = ?, last_error = ? WHERE id = ?",
                         (_now(), error, calendar_id))
        else:                                                    # alter Stand bleibt, nur der Grund kommt dazu
            conn.execute("UPDATE module_familie_calendars SET last_error = ? WHERE id = ?", (error, calendar_id))


async def refresh_calendar(calendar_id: int) -> dict:
    """Holt einen Abo-Kalender. Wirft nichts über das Netz: Fehler landen als Code am Kalender und in der Antwort."""
    # Prüfen und Belegen ohne await dazwischen: im Event-Loop atomar, ein zweiter Klick bekommt sofort
    # already_running statt hinterher noch einmal zu holen (Review d09d1415).
    if calendar_id in _RUNNING:
        return {"ok": False, "error": "already_running"}
    _RUNNING.add(calendar_id)
    try:
        return await _refresh_locked(calendar_id)
    finally:
        _RUNNING.discard(calendar_id)              # nichts bleibt liegen, auch nicht für gelöschte Kalender


async def _refresh_locked(calendar_id: int) -> dict:
    with db() as conn:
        row = conn.execute("SELECT * FROM module_familie_calendars WHERE id = ?", (calendar_id,)).fetchone()
        family_tz = family_tzid(conn)
    if row is None:
        raise coded(status.HTTP_404_NOT_FOUND, "calendar_not_found")
    if row["kind"] != "subscription":
        raise coded(status.HTTP_409_CONFLICT, "calendar_not_subscription")
    try:
        url = normalize_url(row["url"])                      # auch gespeicherte Adressen noch einmal prüfen
    except Exception:
        await asyncio.to_thread(_mark, calendar_id, ok=False, error="url_blocked")
        return {"ok": False, "error": "url_blocked"}
    try:
        data = await fetch_ics(url)
        parsed = await ics_import.parse_async(data, family_tz)
    except FetchError as e:
        await asyncio.to_thread(_mark, calendar_id, ok=False, error=e.code)
        return {"ok": False, "error": e.code}
    except IcsError as e:
        await asyncio.to_thread(_mark, calendar_id, ok=False, error=e.code)
        return {"ok": False, "error": e.code}
    except Exception:
        log.exception("Abo %s: unerwarteter Fehler", calendar_id)
        await asyncio.to_thread(_mark, calendar_id, ok=False, error="internal_error")
        return {"ok": False, "error": "internal_error"}
    counts = await asyncio.to_thread(_store, calendar_id, parsed)
    if counts.get("empty_source"):                           # Bestand bleibt, Fehler sichtbar, kein neuer „Stand“
        await asyncio.to_thread(_mark, calendar_id, ok=False, error=EMPTY_SOURCE)
        return {"ok": False, "error": EMPTY_SOURCE}
    partial = f"partial_errors:{parsed.error_count}" if parsed.error_count else None   # Regel 9: sichtbar am Kalender
    await asyncio.to_thread(_mark, calendar_id, ok=True, error=partial)
    return {"ok": True, "error": partial, **counts, "fehler": parsed.errors, "fehler_anzahl": parsed.error_count,
            "warnungen": parsed.warnings}


async def refresh_route(calendar_id: int, principal: AuthPrincipal) -> dict:
    require_admin(principal)
    result = await refresh_calendar(calendar_id)
    from .calendars import list_calendars

    cal = next((c for c in list_calendars(principal) if c["id"] == calendar_id), None)
    return {**result, "calendar": cal}


async def refresh_all() -> None:
    """Job: alle Abos nacheinander; ein Fehler bei einem hält die anderen nicht auf."""
    with db() as conn:
        ids = [r["id"] for r in conn.execute("SELECT id FROM module_familie_calendars WHERE kind = 'subscription'")]
    for cid in ids:
        try:
            await refresh_calendar(cid)
        except Exception:
            log.exception("Abo %s: Aktualisierung gescheitert", cid)
