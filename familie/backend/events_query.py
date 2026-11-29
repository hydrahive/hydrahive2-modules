"""Termine lesen: Sichtbarkeit im Backend, Wiederholungen zur Laufzeit auflösen.

Sichtbarkeit (Zieldokument familie-kalender.md): `private` sieht nur, wer den Termin angelegt hat. `participants`
sehen der Ersteller und die Konten der beteiligten Personen. `all` sehen alle verknüpften Familienmitglieder. Die
Admin-Rolle hebt das nicht auf. Eine Serie und ihre Ausnahmen teilen sich Sichtbarkeit und Personen des Stammtermins.
"""
from __future__ import annotations

import sqlite3
from datetime import datetime, timedelta

from fastapi import HTTPException, status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.db.connection import db

from . import recurrence as rec
from .access import require_member
from .timeutil import family_tzid, get_tz, parse_day, parse_local, to_utc_text, to_wall, utc_aware

MAX_SPAN_DAYS = 800


def visible_sql(user_id: str) -> tuple[str, tuple]:
    """SQL-Bedingung auf dem Stammtermin `e`: darf `user_id` ihn sehen?

    Achtung: `created_by_user_id` ist nicht immer eine Nutzer-ID. Termine eines Abo-Kalenders tragen `abo:<kalender_id>`
    (siehe `abo._store`). Dieser Wert gehört keinem Konto und darf NIE als Nutzer-ID interpretiert werden (kein
    `get_by_id`, kein Nutzer-Lookup, keine Anzeige als Person). Hier ist er unkritisch: Er wird nur als Text verglichen,
    und Abo-Termine sind ohnehin `visibility = 'all'`."""
    return (
        "(e.created_by_user_id = ? OR e.visibility = 'all' OR (e.visibility = 'participants' AND EXISTS ("
        "SELECT 1 FROM module_familie_event_persons ep JOIN module_familie_persons p ON p.id = ep.person_id "
        "WHERE ep.event_id = e.id AND p.user_id = ?)))",
        (user_id, user_id),
    )


def get_visible(conn: sqlite3.Connection, event_id: int, user_id: str) -> sqlite3.Row:
    """Stammtermin oder 404 – auch für Unsichtbares, damit niemand erfährt, dass es ihn gibt."""
    clause, params = visible_sql(user_id)
    row = conn.execute(
        f"SELECT e.* FROM module_familie_events e WHERE e.id = ? AND e.recurrence_parent_id IS NULL AND {clause}",
        (event_id, *params),
    ).fetchone()
    if row is None:
        raise coded(status.HTTP_404_NOT_FOUND, "event_not_found")
    return row


def persons_of(conn: sqlite3.Connection, event_ids: list[int]) -> dict[int, list[dict]]:
    out: dict[int, list[dict]] = {i: [] for i in event_ids}
    if not event_ids:
        return out
    marks = ",".join("?" * len(event_ids))
    for r in conn.execute(
        f"SELECT ep.event_id, p.id, p.name, p.color FROM module_familie_event_persons ep "
        f"JOIN module_familie_persons p ON p.id = ep.person_id WHERE ep.event_id IN ({marks}) ORDER BY p.sort, p.name",
        event_ids,
    ):
        out[r["event_id"]].append({"id": r["id"], "name": r["name"], "color": r["color"]})
    return out


def _time_fields(row: sqlite3.Row, family_tz) -> dict:
    if row["all_day"]:
        return {"all_day": True, "start_date": row["start_date"], "end_date": row["end_date"]}
    tz = get_tz(row["tzid"])
    return {
        "all_day": False, "start_utc": row["start_utc"], "end_utc": row["end_utc"], "tzid": row["tzid"],
        "start_local": to_wall(row["start_utc"], tz).isoformat(timespec="minutes"),
        "end_local": to_wall(row["end_utc"], tz).isoformat(timespec="minutes"),
    }


def event_out(
    master: sqlite3.Row, persons: list[dict], cal_color: str, user_id: str, *,
    times: dict | None = None, occurrence_key: str | None = None, changed: dict | None = None,
) -> dict:
    """Ein Termin (oder ein Vorkommen einer Serie) für die Oberfläche. `times`/`changed` gelten für Vorkommen."""
    src = {k: master[k] for k in ("title", "location", "note", "color")}
    src.update(changed or {})
    return {
        "id": master["id"], "uid": master["uid"], "calendar_id": master["calendar_id"],
        "title": src["title"], "location": src["location"], "note": src["note"], "color": src["color"],
        "display_color": src["color"] or (persons[0]["color"] if persons else cal_color),
        "visibility": master["visibility"], "mine": master["created_by_user_id"] == user_id,
        "persons": persons, "rrule": master["rrule"], "recurring": master["rrule"] is not None,
        "occurrence_key": occurrence_key, "moved": bool(changed),
        **(times if times is not None else _time_fields(master, None)),
    }


def parse_window(conn: sqlite3.Connection, von: str, bis: str):
    """[von, bis) als Zeitpunkte in der Zeitzone der Familie. Nur Datum = Mitternacht dort."""
    ftz = get_tz(family_tzid(conn))
    try:
        a = parse_local(von) if "T" in von else datetime.combine(parse_day(von), datetime.min.time())
        b = parse_local(bis) if "T" in bis else datetime.combine(parse_day(bis), datetime.min.time())
    except HTTPException:
        raise coded(status.HTTP_400_BAD_REQUEST, "range_invalid") from None
    if b <= a:
        raise coded(status.HTTP_400_BAD_REQUEST, "range_invalid")
    if b - a > timedelta(days=MAX_SPAN_DAYS):
        raise coded(status.HTTP_400_BAD_REQUEST, "range_too_large")
    return ftz, a, b


def _overlaps_allday(first, last_incl, w0: datetime, w1: datetime) -> bool:
    start = datetime.combine(first, datetime.min.time())
    end = datetime.combine(last_incl, datetime.min.time()) + timedelta(days=1)
    return start < w1 and end > w0


def _overlaps_timed(s: datetime, e: datetime, v: datetime, b: datetime) -> bool:
    return s < b and (e > v or (s == e and s >= v))


def list_events(principal: AuthPrincipal, von: str, bis: str, calendar_id: int | None = None,
                person_id: int | None = None) -> dict:
    with db() as conn:
        require_member(conn, principal)
        clause, params = visible_sql(principal.user_id)
        return events_in_window(conn, von, bis, clause, params, principal.user_id, calendar_id, person_id)


def events_in_window(conn: sqlite3.Connection, von: str, bis: str, clause: str, params: tuple, user_id: str,
                     calendar_id: int | None = None, person_id: int | None = None) -> dict:
    """Termine im Fenster [von, bis), Serien aufgelöst, Ausnahmen beachtet. Wer sie sehen darf, bestimmt allein `clause`
    (SQL auf dem Stammtermin `e`, siehe `visible_sql`); die Prüfung auf Mitgliedschaft macht der Aufrufer. Gemeinsamer Weg für
    die Oberfläche (`list_events`) und die Wand der Vitrine (`wall.py`, fester Filter auf „Alle“)."""
    ftz, w0, w1 = parse_window(conn, von, bis)
    v_utc, b_utc = to_utc_text(w0, ftz), to_utc_text(w1, ftz)
    sql = (
        "SELECT e.*, c.color AS cal_color FROM module_familie_events e "
        "JOIN module_familie_calendars c ON c.id = e.calendar_id "
        f"WHERE e.recurrence_parent_id IS NULL AND {clause} AND ("
        "  (e.rrule IS NOT NULL AND ((e.all_day = 0 AND e.start_utc < ?) OR (e.all_day = 1 AND e.start_date <= ?)))"
        "  OR (e.rrule IS NULL AND ((e.all_day = 0 AND e.start_utc < ? AND e.end_utc >= ?)"
        "      OR (e.all_day = 1 AND e.start_date <= ? AND e.end_date >= ?))))"
    )
    args: list = [*params, b_utc, w1.date().isoformat(), b_utc, v_utc, w1.date().isoformat(), w0.date().isoformat()]
    if calendar_id is not None:
        sql += " AND e.calendar_id = ?"
        args.append(calendar_id)
    if person_id is not None:
        sql += " AND EXISTS (SELECT 1 FROM module_familie_event_persons x WHERE x.event_id = e.id AND x.person_id = ?)"
        args.append(person_id)
    masters = conn.execute(sql, args).fetchall()
    ids = [m["id"] for m in masters]
    persons = persons_of(conn, ids)
    exceptions: dict[int, dict[str, sqlite3.Row]] = {i: {} for i in ids}
    if ids:
        marks = ",".join("?" * len(ids))
        for x in conn.execute(
            f"SELECT * FROM module_familie_events WHERE recurrence_parent_id IN ({marks})", ids
        ):
            exceptions[x["recurrence_parent_id"]][x["recurrence_id"]] = x

    items: list[tuple[str, dict]] = []
    truncated = False
    for m in masters:
        pe = persons[m["id"]]

        def add(times: dict, key: str | None = None, changed: dict | None = None) -> None:
            first = times["start_date"] + "T00:00:00" if times["all_day"] else \
                to_wall(times["start_utc"], ftz).isoformat(timespec="seconds")
            items.append((first, event_out(m, pe, m["cal_color"], user_id, times=times,
                                           occurrence_key=key, changed=changed)))

        if m["rrule"] is None:
            times = _time_fields(m, ftz)
            if (_overlaps_allday(parse_day(m["start_date"]), parse_day(m["end_date"]), w0, w1) if m["all_day"]
                    else _overlaps_timed(utc_aware(m["start_utc"]), utc_aware(m["end_utc"]),
                                         utc_aware(v_utc), utc_aware(b_utc))):
                add(times)
            continue
        rule = rec.parse_rule(m["rrule"])
        exc = exceptions[m["id"]]
        room = rec.MAX_OCCURRENCES - len(items)
        if m["all_day"]:
            first, last = parse_day(m["start_date"]), parse_day(m["end_date"])
            span = last - first
            occs, cut = rec.occurrences(rule, datetime.combine(first, datetime.min.time()), span + timedelta(days=1),
                                        w0, w1, tz=None, limit=max(room, 0))
            for o in occs:
                key = rec.occurrence_key(o, True)
                if key in exc:
                    continue
                d = o.date()
                add({"all_day": True, "start_date": d.isoformat(), "end_date": (d + span).isoformat()}, key)
        else:
            etz = get_tz(m["tzid"])
            s_wall, e_wall = to_wall(m["start_utc"], etz), to_wall(m["end_utc"], etz)
            occs, cut = rec.occurrences(rule, s_wall, e_wall - s_wall,
                                        w0.replace(tzinfo=ftz).astimezone(etz).replace(tzinfo=None),
                                        w1.replace(tzinfo=ftz).astimezone(etz).replace(tzinfo=None),
                                        tz=etz, limit=max(room, 0))
            for o in occs:
                key = rec.occurrence_key(o, False)
                if key in exc:
                    continue
                add({"all_day": False, "tzid": m["tzid"], "start_utc": to_utc_text(o, etz),
                     "end_utc": to_utc_text(o + (e_wall - s_wall), etz),
                     "start_local": o.isoformat(timespec="minutes"),
                     "end_local": (o + (e_wall - s_wall)).isoformat(timespec="minutes")}, key)
        truncated = truncated or cut
        # Ausnahmen: eigene Zeit, auch wenn das ursprüngliche Vorkommen außerhalb des Fensters lag.
        for key, x in exc.items():
            if x["cancelled"]:
                continue
            times = _time_fields(x, ftz)
            if x["all_day"]:
                inside = _overlaps_allday(parse_day(x["start_date"]), parse_day(x["end_date"]), w0, w1)
            else:
                inside = _overlaps_timed(utc_aware(x["start_utc"]), utc_aware(x["end_utc"]),
                                         utc_aware(v_utc), utc_aware(b_utc))
            if inside:
                add(times, key, {k: x[k] for k in ("title", "location", "note", "color")})
    items.sort(key=lambda it: (it[0], it[1]["title"]))
    return {"von": von, "bis": bis, "events": [i[1] for i in items], "truncated": truncated}
