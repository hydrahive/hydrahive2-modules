"""ICS-Export (Datei zum Herunterladen für Apple und Google Kalender).

Exportiert werden nur Termine, die der Aufrufer sehen darf – derselbe Filter `visible_sql` wie bei der Termin-Liste
(private Termine anderer, auch von Admins, fehlen). Serien gehen als RRULE + EXDATE hinaus, verschobene Vorkommen als
VEVENT mit derselben UID und RECURRENCE-ID, abgesagte als EXDATE. Zeiten tragen die Zeitzone des Termins (TZID samt
VTIMEZONE), ganztägige Termine sind reine Daten (VALUE=DATE, Ende ausschließlich). Personen und Sichtbarkeit werden nicht
exportiert. Es wird nichts an Google oder Apple gesendet; die Datei wird nur ausgeliefert.
"""
from __future__ import annotations

import sqlite3
from datetime import date, datetime, time, timedelta, timezone

from fastapi import Response, status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.db.connection import db
from icalendar import Calendar, Event, vRecur

from . import recurrence as rec
from .access import require_member
from .events_query import visible_sql
from .ics_parse import one_line_breaks
from .timeutil import get_tz, parse_day, utc_aware

FILENAME = "familie.ics"


def _stamp(row: sqlite3.Row) -> datetime:
    try:
        return datetime.strptime(row["updated_at"], "%Y-%m-%dT%H:%M:%S.%fZ").replace(tzinfo=timezone.utc)
    except (ValueError, TypeError):
        return datetime.now(timezone.utc)


def _set_times(ev: Event, row: sqlite3.Row) -> None:
    if row["all_day"]:
        ev.add("dtstart", parse_day(row["start_date"]))
        ev.add("dtend", parse_day(row["end_date"]) + timedelta(days=1))      # ICS: Ende ausschließlich
        return
    tz = get_tz(row["tzid"])
    ev.add("dtstart", utc_aware(row["start_utc"]).astimezone(tz))
    ev.add("dtend", utc_aware(row["end_utc"]).astimezone(tz))


def _rrule_text(text: str, row: sqlite3.Row) -> str:
    """Unser UNTIL=Datum gilt bis Tagesende in Wandzeit; bei Terminen mit Uhrzeit verlangt ICS einen Zeitpunkt (UTC)."""
    rule = rec.parse_rule(text)
    out = rule.canonical()
    if rule.until_date and not row["all_day"]:
        end = datetime.combine(rule.until_date, time(23, 59, 59), tzinfo=get_tz(row["tzid"]))
        stamp = end.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        out = out.replace("UNTIL=" + rule.until_date.strftime("%Y%m%d"), "UNTIL=" + stamp)
    return out


def _key_value(key: str, row: sqlite3.Row):
    """`recurrence_id`-Schlüssel (Tag bzw. Wandzeit) → date bzw. Wandzeit mit Zone des Stammtermins."""
    if row["all_day"]:
        return date.fromisoformat(key[:10])
    return datetime.fromisoformat(key).replace(tzinfo=get_tz(row["tzid"]))


def _base(row: sqlite3.Row) -> Event:
    ev = Event()
    ev.add("uid", row["uid"].replace("\r", "").replace("\n", ""))
    ev.add("dtstamp", _stamp(row))
    ev.add("summary", one_line_breaks(row["title"]))       # kein rohes CR in der Datei (Security-Review 5720e333)
    if row["location"]:
        ev.add("location", one_line_breaks(row["location"]))
    if row["note"]:
        ev.add("description", one_line_breaks(row["note"]))
    return ev


def build_calendar(rows: list[sqlite3.Row], exceptions: dict[int, list[sqlite3.Row]]) -> bytes:
    cal = Calendar()
    cal.add("prodid", "-//HydraHive//Familie//DE")
    cal.add("version", "2.0")
    cal.add("calscale", "GREGORIAN")
    for m in rows:
        ev = _base(m)
        _set_times(ev, m)
        exc = exceptions.get(m["id"], [])
        if m["rrule"]:
            ev.add("rrule", vRecur.from_ical(_rrule_text(m["rrule"], m)))
            gone = sorted(x["recurrence_id"] for x in exc if x["cancelled"])
            if gone:
                ev.add("exdate", [_key_value(k, m) for k in gone])
        cal.add_component(ev)
        for x in exc:
            if x["cancelled"]:
                continue
            moved = _base(x)
            _set_times(moved, x)
            moved.add("recurrence-id", _key_value(x["recurrence_id"], m))
            cal.add_component(moved)
    if rows:
        cal.add_missing_timezones()
    return cal.to_ical()


def export_ics(principal: AuthPrincipal, calendar_id: int | None = None) -> Response:
    with db() as conn:
        require_member(conn, principal)
        clause, params = visible_sql(principal.user_id)
        sql = f"SELECT e.* FROM module_familie_events e WHERE e.recurrence_parent_id IS NULL AND {clause}"
        args: list = [*params]
        if calendar_id is not None:
            if conn.execute("SELECT 1 FROM module_familie_calendars WHERE id = ?", (calendar_id,)).fetchone() is None:
                raise coded(status.HTTP_404_NOT_FOUND, "calendar_not_found")
            sql += " AND e.calendar_id = ?"
            args.append(calendar_id)
        rows = conn.execute(sql + " ORDER BY e.id", args).fetchall()
        exceptions: dict[int, list[sqlite3.Row]] = {}
        # Ausnahmen nur zu Stammterminen, die der Aufrufer sehen darf (rows ist schon gefiltert).
        for i in range(0, len(rows), 500):
            chunk = [r["id"] for r in rows[i:i + 500]]
            for x in conn.execute(
                "SELECT * FROM module_familie_events WHERE recurrence_parent_id IN (%s) ORDER BY recurrence_id"
                % ",".join("?" * len(chunk)), chunk,
            ):
                exceptions.setdefault(x["recurrence_parent_id"], []).append(x)
    return Response(
        content=build_calendar(list(rows), exceptions), media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{FILENAME}"', "Cache-Control": "no-store"},
    )
