"""Migration 002: Prüfungen auf DB-Ebene (Security-Review 503d0981, sollte)."""
from __future__ import annotations

import sqlite3

import pytest


@pytest.fixture
def conn(client):
    from hydrahive.db.connection import db

    with db() as c:
        yield c


def _cal(conn, kind="local", url=None):
    return conn.execute("INSERT INTO module_familie_calendars(name, color, kind, url) VALUES('T', '#336699', ?, ?)",
                        (kind, url)).lastrowid


def test_local_calendar_with_url_is_rejected(conn) -> None:
    with pytest.raises(sqlite3.IntegrityError, match="calendar_url"):
        _cal(conn, "local", "https://example.org/a.ics")


def test_subscription_url_too_long_is_rejected(conn) -> None:
    with pytest.raises(sqlite3.IntegrityError, match="calendar_url"):
        _cal(conn, "subscription", "https://example.org/" + "a" * 3000)


def test_subscription_with_normal_url_is_fine(conn) -> None:
    assert _cal(conn, "subscription", "https://example.org/a.ics")


def test_event_with_wrong_utc_format_is_rejected(conn) -> None:
    cid = _cal(conn)
    with pytest.raises(sqlite3.IntegrityError, match="utc_format"):
        conn.execute("INSERT INTO module_familie_events(uid, calendar_id, title, start_utc, end_utc, created_by_user_id) "
                     "VALUES('u1', ?, 'x', '1.12.2026 10 Uhr', '2026-12-01T11:00:00Z', 'u')", (cid,))
    conn.execute("INSERT INTO module_familie_events(uid, calendar_id, title, start_utc, end_utc, created_by_user_id) "
                 "VALUES('u2', ?, 'x', '2026-12-01T10:00:00Z', '2026-12-01T11:00:00Z', 'u')", (cid,))
