from __future__ import annotations

import sqlite3

from conftest import PREFIX, USERS


def _family(client, admin_headers):
    client.post(f"{PREFIX}/persons", headers=admin_headers,
                json={"name": "Mama", "color": "#ff8800", "user_id": USERS["mama"][0]})


def test_calendar_crud_by_member(client, admin_headers, mama_headers) -> None:
    _family(client, admin_headers)
    r = client.post(f"{PREFIX}/calendars", headers=mama_headers, json={"name": "Arzt", "color": "#00aa88"})
    assert r.status_code == 201, r.text
    cid = r.json()["id"]
    assert r.json()["kind"] == "local" and r.json()["sichtbar"] is True
    r = client.put(f"{PREFIX}/calendars/{cid}", headers=mama_headers, json={"sichtbar": False, "name": "Ärzte"})
    assert r.json()["sichtbar"] is False and r.json()["name"] == "Ärzte"
    assert [c["id"] for c in client.get(f"{PREFIX}/calendars", headers=mama_headers).json()] == [cid]
    assert client.delete(f"{PREFIX}/calendars/{cid}", headers=mama_headers).status_code == 204
    assert client.delete(f"{PREFIX}/calendars/{cid}", headers=mama_headers).status_code == 404


def test_unlinked_user_cannot_touch_calendars(client, admin_headers, fremd_headers) -> None:
    _family(client, admin_headers)
    cid = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Familie"}).json()["id"]
    for r in (
        client.post(f"{PREFIX}/calendars", headers=fremd_headers, json={"name": "Hack"}),
        client.put(f"{PREFIX}/calendars/{cid}", headers=fremd_headers, json={"name": "Hack"}),
        client.delete(f"{PREFIX}/calendars/{cid}", headers=fremd_headers),
    ):
        assert r.status_code == 403 and r.json()["detail"]["code"] == "nicht_verknuepft"
    assert [c["name"] for c in client.get(f"{PREFIX}/calendars", headers=admin_headers).json()] == ["Familie"]


def test_migration_schema_and_defaults(client) -> None:
    from hydrahive.db.connection import db

    with db() as conn:
        names = {r[0] for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'module\\_familie\\_%' ESCAPE '\\'")}
        tz = conn.execute("SELECT timezone FROM module_familie_settings WHERE id = 1").fetchone()[0]
    assert names == {
        "module_familie_settings", "module_familie_persons", "module_familie_calendars",
        "module_familie_events", "module_familie_event_persons",
    }
    assert tz == "Europe/Berlin"


def test_event_table_constraints(client) -> None:
    from hydrahive.db.connection import db

    with db() as conn:
        cal = conn.execute("INSERT INTO module_familie_calendars(name,color) VALUES('K','#112233')").lastrowid
        ok = ("INSERT INTO module_familie_events(uid,calendar_id,title,start_date,end_date,all_day,created_by_user_id) "
              "VALUES(?,?,?,?,?,1,'u')")
        conn.execute(ok, ("a", cal, "T", "2026-12-01", "2026-12-02"))
        try:
            conn.execute(ok, ("a", cal, "T2", "2026-12-01", "2026-12-02"))
            raise AssertionError("gleiche UID im selben Kalender muss abgelehnt werden")
        except sqlite3.IntegrityError:
            pass
        try:
            conn.execute("INSERT INTO module_familie_events(uid,calendar_id,title,all_day,created_by_user_id) "
                         "VALUES('b',?,'T',0,'u')", (cal,))
            raise AssertionError("Termin ohne Zeiten muss abgelehnt werden")
        except sqlite3.IntegrityError:
            pass
