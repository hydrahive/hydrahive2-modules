"""ICS-Import (Datei) in einen lokalen Kalender.

Upsert über `(calendar_id, uid, recurrence_id)`: Ein zweiter Import derselben Datei verdoppelt nichts, sondern
aktualisiert. Importierte Termine gehören dem Importierenden (`created_by`), sind `participants` (sicherer Standard:
nicht aus Versehen für alle sichtbar) und haben keine Personen. Fremde Termine im selben Kalender (andere Ersteller,
mglw. private) werden nie überschrieben und nie gelesen – sie zählen als „übersprungen“.

Das Parsen läuft in `ics_parse` (Regeln 1–9); hier gelten Regel 1 (Upload-Limit), Regel 2 (Parsen in
`asyncio.to_thread` unter `wait_for`) und Regel 4 (Abgleich nur über UID/RECURRENCE-ID als Text).
"""
from __future__ import annotations

import asyncio
import sqlite3
from datetime import datetime

from fastapi import Request, UploadFile, status
from starlette.datastructures import UploadFile as StarletteUpload
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.db.connection import db

from . import ics_parse
from .access import require_member
from .events import _check_calendar
from .ics_parse import IcsError, ParsedEvent, ParseResult
from .timeutil import family_tzid, get_tz

_STATUS = {"ics_too_large": 413, "parse_timeout": 408}
_COLS = ("title", "location", "note", "all_day", "start_date", "end_date", "start_utc", "end_utc", "tzid")


# Datei plus Multipart-Rahmen; mehr nimmt der Endpunkt gar nicht erst an.
MAX_BODY = ics_parse.MAX_BYTES + 64 * 1024


async def upload_from(request: Request) -> StarletteUpload:
    """Feld `file` aus dem Multipart-Body – erst nach der Größenprüfung über `Content-Length` (ohne Angabe: 411)."""
    raw = request.headers.get("content-length")
    if raw is None or not raw.isdigit():
        raise coded(status.HTTP_411_LENGTH_REQUIRED, "length_required")
    if int(raw) > MAX_BODY:
        raise coded(413, "ics_too_large")
    form = await request.form(max_files=1, max_fields=5)
    file = form.get("file")
    if not isinstance(file, StarletteUpload):        # request.form() liefert die Starlette-Klasse
        await form.close()
        raise coded(status.HTTP_400_BAD_REQUEST, "file_missing")
    return file


async def read_limited(file: UploadFile) -> bytes:
    """Regel 1: höchstens 5 MB lesen; ein Byte mehr genügt, um abzulehnen."""
    data = await file.read(ics_parse.MAX_BYTES + 1)
    ics_parse.check_size(len(data))
    return data


def http_error(e: IcsError):
    return coded(_STATUS.get(e.code, status.HTTP_400_BAD_REQUEST), e.code)


async def parse_async(data: bytes, family_tz: str) -> ParseResult:
    """Regel 2: Parsen im Thread, mit Zeitlimit (der Parser prüft zusätzlich selbst eine Frist)."""
    try:
        return await asyncio.wait_for(asyncio.to_thread(ics_parse.parse_ics, data, family_tz), ics_parse.PARSE_SECONDS)
    except asyncio.TimeoutError:
        raise IcsError("parse_timeout") from None


def _wall_key(value, master: sqlite3.Row) -> str:
    """RECURRENCE-ID/EXDATE → `recurrence_id`-Schlüssel des Stammtermins (Tag bzw. Wandzeit auf die Sekunde)."""
    if master["all_day"]:
        if isinstance(value, datetime):
            return value.astimezone(get_tz(master["tzid"])).date().isoformat()
        return value.isoformat()
    if not isinstance(value, datetime):
        return datetime.combine(value, datetime.min.time()).isoformat(timespec="seconds")
    return value.astimezone(get_tz(master["tzid"])).replace(tzinfo=None).isoformat(timespec="seconds")


def _values(p: ParsedEvent) -> dict:
    return {c: getattr(p, c) for c in _COLS}


def _insert(conn: sqlite3.Connection, calendar_id: int, user_id: str, p: ParsedEvent, *, rrule: str | None,
            visibility: str = "participants", parent: int | None = None, key: str | None = None,
            cancelled: bool = False) -> int:
    v = _values(p)
    cur = conn.execute(
        "INSERT INTO module_familie_events(uid,calendar_id,title,start_utc,end_utc,all_day,start_date,end_date,tzid,"
        "location,note,visibility,created_by_user_id,rrule,recurrence_parent_id,recurrence_id,cancelled) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (p.uid, calendar_id, v["title"], v["start_utc"], v["end_utc"], int(v["all_day"]), v["start_date"], v["end_date"],
         v["tzid"], v["location"], v["note"], visibility, user_id, rrule, parent, key, int(cancelled)),
    )
    return int(cur.lastrowid)


def _update_master(conn: sqlite3.Connection, row_id: int, p: ParsedEvent) -> None:
    v = _values(p)
    conn.execute(
        "UPDATE module_familie_events SET title=?, location=?, note=?, all_day=?, start_date=?, end_date=?, start_utc=?, "
        "end_utc=?, tzid=?, rrule=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",
        (v["title"], v["location"], v["note"], int(v["all_day"]), v["start_date"], v["end_date"], v["start_utc"],
         v["end_utc"], v["tzid"], p.rrule, row_id),
    )


def import_events(conn: sqlite3.Connection, calendar_id: int, user_id: str, parsed: ParseResult, *,
                  visibility: str = "participants") -> dict:
    """Schreibt die gelesenen Termine; `conn` ist eine offene (immediate) Transaktion."""
    neu = aktualisiert = 0
    uebersprungen = parsed.skipped                              # z. B. abgesagte Einzeltermine
    masters: dict[str, sqlite3.Row] = {}
    notes: list[str] = []
    foreign: set[str] = set()                                  # fremde UIDs: weder zählen noch melden (kein Orakel)
    for p in (e for e in parsed.events if e.rid is None):
        row = conn.execute(
            "SELECT * FROM module_familie_events WHERE calendar_id = ? AND uid = ? AND recurrence_id IS NULL",
            (calendar_id, p.uid)).fetchone()
        if row is None:
            rid = _insert(conn, calendar_id, user_id, p, rrule=p.rrule, visibility=visibility)
            neu += 1
        elif row["created_by_user_id"] != user_id:          # fremder Termin: nie überschreiben, nie verraten
            foreign.add(p.uid)                                 # (Security-Review 5720e333: Zähler wäre ein UID-Orakel)
            continue
        else:
            rid = row["id"]
            _update_master(conn, rid, p)
            conn.execute("DELETE FROM module_familie_events WHERE recurrence_parent_id = ?", (rid,))
            aktualisiert += 1
        masters[p.uid] = conn.execute("SELECT * FROM module_familie_events WHERE id = ?", (rid,)).fetchone()
        if p.rrule:                                            # EXDATE = abgesagte Vorkommen
            for ex in p.exdates:
                key = _wall_key(ex, masters[p.uid])
                if conn.execute("SELECT 1 FROM module_familie_events WHERE recurrence_parent_id=? AND recurrence_id=?",
                                (rid, key)).fetchone() is None:
                    _insert(conn, calendar_id, user_id, p, rrule=None, parent=rid, key=key, cancelled=True,
                            visibility=visibility)
    for p in (e for e in parsed.events if e.rid is not None):
        if p.uid in foreign:
            continue
        master = masters.get(p.uid)
        if master is None or not master["rrule"]:
            uebersprungen += 1                                 # Ausnahme ohne Serie (oder zu fremder Serie)
            notes.append("exception_without_series")
            continue
        key = _wall_key(p.rid, master)
        conn.execute("DELETE FROM module_familie_events WHERE recurrence_parent_id=? AND recurrence_id=?",
                     (master["id"], key))
        _insert(conn, calendar_id, user_id, p, rrule=None, parent=master["id"], key=key, cancelled=p.cancelled,
                visibility=visibility)
        neu += 1
    return {"neu": neu, "aktualisiert": aktualisiert, "uebersprungen": uebersprungen, "notes": notes}


async def import_ics(calendar_id: int, file: UploadFile, principal: AuthPrincipal) -> dict:
    try:
        data = await read_limited(file)
        with db() as conn:                                     # Rechte und Kalender vor dem Parsen prüfen
            require_member(conn, principal)
            _check_calendar(conn, calendar_id)
            family_tz = family_tzid(conn)
        parsed = await parse_async(data, family_tz)
    except IcsError as e:
        raise http_error(e) from None

    def write() -> dict:
        with db(immediate=True) as conn:
            require_member(conn, principal)
            _check_calendar(conn, calendar_id)
            return import_events(conn, calendar_id, principal.user_id, parsed)

    counts = await asyncio.to_thread(write)
    warnings = list(parsed.warnings) + sorted(set(counts.pop("notes")))
    return {
        "neu": counts["neu"], "aktualisiert": counts["aktualisiert"],
        "uebersprungen": counts["uebersprungen"] + parsed.error_count, "fehler": parsed.errors,
        "fehler_anzahl": parsed.error_count, "warnungen": warnings,
    }
