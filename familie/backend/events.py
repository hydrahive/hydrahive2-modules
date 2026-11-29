"""Termine anlegen, ändern, löschen und einzelne Vorkommen einer Serie verschieben oder absagen."""
from __future__ import annotations

import sqlite3
import uuid
from datetime import datetime

from fastapi import status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.db.connection import db

from . import recurrence as rec
from .access import require_member
from .events_query import event_out, get_visible, persons_of
from .models import EventIn, EventUpdate, OccurrenceUpdate
from .timeutil import family_tzid, get_tz, parse_day, resolve_times, to_wall

_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ','now')"


def _rule_text(text: str | None) -> str | None:
    if text is None or not text.strip():
        return None
    try:
        return rec.parse_rule(text).canonical()
    except rec.RuleError as e:
        raise coded(status.HTTP_400_BAD_REQUEST, e.code) from None


def _check_calendar(conn: sqlite3.Connection, calendar_id: int) -> sqlite3.Row:
    row = conn.execute("SELECT * FROM module_familie_calendars WHERE id = ?", (calendar_id,)).fetchone()
    if row is None:
        raise coded(status.HTTP_404_NOT_FOUND, "calendar_not_found")
    if row["kind"] != "local":
        raise coded(status.HTTP_409_CONFLICT, "subscription_read_only")
    return row


def _not_subscription(conn: sqlite3.Connection, row: sqlite3.Row) -> None:
    """Termine eines Abo-Kalenders sind nur lesend (Regel 10) – vor dem Besitzer-Check, damit der Grund klar ist."""
    kind = conn.execute("SELECT kind FROM module_familie_calendars WHERE id = ?", (row["calendar_id"],)).fetchone()
    if kind is not None and kind["kind"] != "local":
        raise coded(status.HTTP_409_CONFLICT, "subscription_read_only")


def _check_persons(conn: sqlite3.Connection, person_ids: list[int]) -> list[int]:
    ids = sorted(set(person_ids))
    if ids:
        found = conn.execute(
            f"SELECT COUNT(*) FROM module_familie_persons WHERE id IN ({','.join('?' * len(ids))})", ids
        ).fetchone()[0]
        if found != len(ids):
            raise coded(status.HTTP_400_BAD_REQUEST, "person_not_found")
    return ids


def _set_persons(conn: sqlite3.Connection, event_id: int, ids: list[int]) -> None:
    conn.execute("DELETE FROM module_familie_event_persons WHERE event_id = ?", (event_id,))
    conn.executemany("INSERT INTO module_familie_event_persons(event_id, person_id) VALUES(?,?)",
                     [(event_id, i) for i in ids])


def _out(conn: sqlite3.Connection, event_id: int, user_id: str) -> dict:
    row = conn.execute("SELECT e.*, c.color AS cal_color FROM module_familie_events e "
                       "JOIN module_familie_calendars c ON c.id = e.calendar_id WHERE e.id = ?", (event_id,)).fetchone()
    return event_out(row, persons_of(conn, [event_id])[event_id], row["cal_color"], user_id)


def _owner_only(row: sqlite3.Row, principal: AuthPrincipal) -> None:
    """Ändern und Löschen darf, wer den Termin angelegt hat. Sehen allein reicht nicht; Admin-Rolle ersetzt es nicht."""
    if row["created_by_user_id"] != principal.user_id:
        raise coded(status.HTTP_403_FORBIDDEN, "not_owner")


def create_event(body: EventIn, principal: AuthPrincipal) -> dict:
    with db(immediate=True) as conn:
        require_member(conn, principal)
        _check_calendar(conn, body.calendar_id)
        ids = _check_persons(conn, body.person_ids)
        tzid = body.tzid or family_tzid(conn)
        times = resolve_times(body.all_day, body.start_date, body.end_date, body.start_local, body.end_local, tzid)
        cur = conn.execute(
            "INSERT INTO module_familie_events(uid,calendar_id,title,start_utc,end_utc,all_day,start_date,end_date,"
            "tzid,location,note,color,visibility,created_by_user_id,rrule) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (f"{uuid.uuid4()}@hydrahive-familie", body.calendar_id, body.title, times["start_utc"], times["end_utc"],
             times["all_day"], times["start_date"], times["end_date"], times["tzid"], body.location, body.note,
             body.color, body.visibility, principal.user_id, _rule_text(body.rrule)),
        )
        event_id = int(cur.lastrowid)
        _set_persons(conn, event_id, ids)
        return _out(conn, event_id, principal.user_id)


def get_event(event_id: int, principal: AuthPrincipal) -> dict:
    with db() as conn:
        require_member(conn, principal)
        get_visible(conn, event_id, principal.user_id)
        return _out(conn, event_id, principal.user_id)


def update_event(event_id: int, body: EventUpdate, principal: AuthPrincipal) -> dict:
    with db(immediate=True) as conn:
        require_member(conn, principal)
        row = get_visible(conn, event_id, principal.user_id)
        _not_subscription(conn, row)
        _owner_only(row, principal)
        data = body.model_dump(exclude_unset=True)
        calendar_id = data.get("calendar_id", row["calendar_id"])
        if calendar_id != row["calendar_id"]:
            _check_calendar(conn, calendar_id)
        timing = {"all_day", "start_date", "end_date", "start_local", "end_local", "tzid"} & data.keys()
        if timing:
            all_day = bool(data.get("all_day", row["all_day"]))
            tzid = data.get("tzid") or row["tzid"]
            times = resolve_times(all_day, data.get("start_date"), data.get("end_date"),
                                  data.get("start_local"), data.get("end_local"), tzid)
        else:
            times = {k: row[k] for k in ("all_day", "start_date", "end_date", "start_utc", "end_utc", "tzid")}
        rrule = row["rrule"]
        if body.clear_rrule:
            rrule = None
        elif "rrule" in data:
            rrule = _rule_text(body.rrule)
        color = None if body.clear_color else data.get("color", row["color"])
        # Zeit oder Wiederholung geändert: die Ausnahmen gehörten zu den alten Vorkommen und gelten nicht mehr.
        dropped = 0
        if timing or rrule != row["rrule"]:
            dropped = conn.execute("DELETE FROM module_familie_events WHERE recurrence_parent_id = ?",
                                   (event_id,)).rowcount
        conn.execute(
            "UPDATE module_familie_events SET calendar_id=?, title=?, start_utc=?, end_utc=?, all_day=?, start_date=?, "
            f"end_date=?, tzid=?, location=?, note=?, color=?, visibility=?, rrule=?, updated_at={_NOW} WHERE id=?",
            (calendar_id, (data.get("title") or row["title"]).strip(), times["start_utc"], times["end_utc"],
             times["all_day"], times["start_date"], times["end_date"], times["tzid"],
             data.get("location", row["location"]), data.get("note", row["note"]), color,
             data.get("visibility", row["visibility"]), rrule, event_id),
        )
        if body.person_ids is not None:
            _set_persons(conn, event_id, _check_persons(conn, body.person_ids))
        # Die Oberfläche warnt damit, dass verschobene oder abgesagte Einzeltermine der Serie weg sind (Review bf630da8).
        return {**_out(conn, event_id, principal.user_id), "exceptions_dropped": dropped}


def delete_event(event_id: int, principal: AuthPrincipal) -> None:
    with db(immediate=True) as conn:
        require_member(conn, principal)
        row = get_visible(conn, event_id, principal.user_id)
        _not_subscription(conn, row)
        _owner_only(row, principal)
        conn.execute("DELETE FROM module_familie_events WHERE id = ?", (event_id,))


def _master_for_occurrence(conn: sqlite3.Connection, event_id: int, key: str, principal: AuthPrincipal):
    require_member(conn, principal)
    row = get_visible(conn, event_id, principal.user_id)
    _not_subscription(conn, row)
    _owner_only(row, principal)
    if row["rrule"] is None:
        raise coded(status.HTTP_409_CONFLICT, "event_not_recurring")
    rule = rec.parse_rule(row["rrule"])
    if row["all_day"]:
        start, tz = datetime.combine(parse_day(row["start_date"]), datetime.min.time()), None
    else:
        tz = get_tz(row["tzid"])
        start = to_wall(row["start_utc"], tz)
    if not rec.is_occurrence(rule, start, key, bool(row["all_day"]), tz=tz):
        raise coded(status.HTTP_404_NOT_FOUND, "occurrence_not_found")
    return row


def _exception_row(conn: sqlite3.Connection, event_id: int, key: str) -> sqlite3.Row | None:
    return conn.execute("SELECT * FROM module_familie_events WHERE recurrence_parent_id = ? AND recurrence_id = ?",
                        (event_id, key)).fetchone()


def move_occurrence(event_id: int, key: str, body: OccurrenceUpdate, principal: AuthPrincipal) -> dict:
    """Ein Vorkommen verschieben oder ändern. Ohne Zeitangabe bleibt es zur selben Zeit, nur Titel usw. ändern sich."""
    with db(immediate=True) as conn:
        m = _master_for_occurrence(conn, event_id, key, principal)
        data = body.model_dump(exclude_unset=True)
        timing = {"start_date", "end_date", "start_local", "end_local"} & data.keys()
        if timing:
            times = resolve_times(bool(m["all_day"]), data.get("start_date"), data.get("end_date"),
                                  data.get("start_local"), data.get("end_local"), m["tzid"])
        elif m["all_day"]:
            span = parse_day(m["end_date"]) - parse_day(m["start_date"])
            first = parse_day(key)
            times = resolve_times(True, first.isoformat(), (first + span).isoformat(), None, None, m["tzid"])
        else:
            etz = get_tz(m["tzid"])
            dur = to_wall(m["end_utc"], etz) - to_wall(m["start_utc"], etz)
            first = datetime.fromisoformat(key)
            times = resolve_times(False, None, None, first.isoformat(timespec="minutes"),
                                  (first + dur).isoformat(timespec="minutes"), m["tzid"])
        old = _exception_row(conn, event_id, key)
        if old is not None:
            conn.execute("DELETE FROM module_familie_events WHERE id = ?", (old["id"],))
        cur = conn.execute(
            "INSERT INTO module_familie_events(uid,calendar_id,title,start_utc,end_utc,all_day,start_date,end_date,"
            "tzid,location,note,color,visibility,created_by_user_id,rrule,recurrence_parent_id,recurrence_id) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,?,?)",
            (m["uid"], m["calendar_id"], data.get("title") or m["title"], times["start_utc"], times["end_utc"],
             times["all_day"], times["start_date"], times["end_date"], times["tzid"],
             data.get("location", m["location"]), data.get("note", m["note"]), data.get("color", m["color"]),
             m["visibility"], m["created_by_user_id"], event_id, key),
        )
        x = conn.execute("SELECT * FROM module_familie_events WHERE id = ?", (cur.lastrowid,)).fetchone()
        return {"event_id": event_id, "occurrence_key": key, "cancelled": False,
                "moved": {k: x[k] for k in ("title", "location", "note", "color", "all_day", "start_utc",
                                            "end_utc", "start_date", "end_date")}}


def cancel_occurrence(event_id: int, key: str, principal: AuthPrincipal) -> dict:
    """Ein Vorkommen absagen: die Serie bleibt, nur dieser Tag fällt aus."""
    with db(immediate=True) as conn:
        m = _master_for_occurrence(conn, event_id, key, principal)
        old = _exception_row(conn, event_id, key)
        if old is not None:
            conn.execute("DELETE FROM module_familie_events WHERE id = ?", (old["id"],))
        conn.execute(
            "INSERT INTO module_familie_events(uid,calendar_id,title,start_utc,end_utc,all_day,start_date,end_date,"
            "tzid,visibility,created_by_user_id,recurrence_parent_id,recurrence_id,cancelled) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,1)",
            (m["uid"], m["calendar_id"], m["title"], m["start_utc"], m["end_utc"], m["all_day"], m["start_date"],
             m["end_date"], m["tzid"], m["visibility"], m["created_by_user_id"], event_id, key),
        )
        return {"event_id": event_id, "occurrence_key": key, "cancelled": True}


def restore_occurrence(event_id: int, key: str, principal: AuthPrincipal) -> None:
    """Absage oder Verschiebung eines Vorkommens zurücknehmen (zurück zur Serie)."""
    with db(immediate=True) as conn:
        require_member(conn, principal)
        row = get_visible(conn, event_id, principal.user_id)
        _not_subscription(conn, row)
        _owner_only(row, principal)
        old = _exception_row(conn, event_id, key)
        if old is None:
            raise coded(status.HTTP_404_NOT_FOUND, "occurrence_not_found")
        conn.execute("DELETE FROM module_familie_events WHERE id = ?", (old["id"],))


