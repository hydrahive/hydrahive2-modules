"""Rundlauf Export → Import (F6): gleiche Termine, keine Dubletten, Wandzeit über die Sommerzeit hinweg stabil."""
from __future__ import annotations

import pytest
from conftest import PREFIX, USERS


@pytest.fixture
def fam(client, admin_headers):
    client.post(f"{PREFIX}/persons", headers=admin_headers,
                json={"name": "Papa", "color": "#336699", "user_id": USERS["admin"][0]})
    return {"quelle": client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Quelle"}).json()["id"],
            "ziel": client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Ziel"}).json()["id"]}


def _make(client, h, cal):
    def ev(title, **kw):
        body = {"calendar_id": cal, "title": title, **kw}
        r = client.post(f"{PREFIX}/events", headers=h, json=body)
        assert r.status_code == 201, r.text
        return r.json()

    ev("Spät", start_local="2026-12-01T23:00", end_local="2026-12-01T23:45", location="Bahnhof", note="Notiz; mit, Zeichen")
    ev("Urlaub", all_day=True, start_date="2026-12-24", end_date="2026-12-26")
    # Sommerzeit: Beginn der Serie liegt vor der Umstellung (28.03.2027), läuft hinüber
    s = ev("Chor", start_local="2027-03-23T19:00", end_local="2027-03-23T20:00", rrule="FREQ=WEEKLY;BYDAY=TU;COUNT=6")
    # Winterzeit: Serie über 25.10.2026 hinweg
    w = ev("Frühsport", start_local="2026-10-20T07:30", end_local="2026-10-20T08:00", rrule="FREQ=WEEKLY;BYDAY=TU;COUNT=4")
    client.post(f"{PREFIX}/events/{s['id']}/occurrences/2027-03-30T19:00:00/cancel", headers=h)
    client.put(f"{PREFIX}/events/{s['id']}/occurrences/2027-04-06T19:00:00", headers=h,
               json={"start_local": "2027-04-06T20:00", "end_local": "2027-04-06T21:00"})
    return s, w


def _view(client, h, cal):
    r = client.get(f"{PREFIX}/events", headers=h, params={"von": "2026-10-01", "bis": "2027-06-01", "calendar_id": cal})
    assert r.status_code == 200
    return sorted((e["title"], e.get("start_local") or e["start_date"], e.get("end_local") or e["end_date"],
                   e["location"], e["note"]) for e in r.json()["events"])


def _import(client, h, cal, data):
    return client.post(f"{PREFIX}/calendars/{cal}/import", headers=h, files={"file": ("f.ics", data, "text/calendar")})


def _count(cal):
    from hydrahive.db.connection import db

    with db() as conn:
        return conn.execute("SELECT COUNT(*) FROM module_familie_events WHERE calendar_id = ?", (cal,)).fetchone()[0]


def test_roundtrip_same_events_dst_and_all_day(client, admin_headers, fam) -> None:
    _make(client, admin_headers, fam["quelle"])
    before = _view(client, admin_headers, fam["quelle"])
    assert len(before) == 11          # Spät 1 + Urlaub 1 + Chor 5 (eine abgesagt) + Frühsport 4
    data = client.get(f"{PREFIX}/export.ics", headers=admin_headers, params={"calendar_id": fam["quelle"]}).content
    r = _import(client, admin_headers, fam["ziel"], data)
    assert r.status_code == 200, r.text
    assert r.json()["fehler"] == [] and r.json()["warnungen"] == []
    after = _view(client, admin_headers, fam["ziel"])
    assert after == before
    # Sommerzeit: Chor bleibt 19:00 Wandzeit vor (23.03.) und nach (30.03. abgesagt → 06.04. verschoben auf 20:00) der Umstellung
    chor = [x[1] for x in after if x[0] == "Chor"]
    assert "2027-03-23T19:00" in chor and "2027-03-30T19:00" not in chor and "2027-04-06T20:00" in chor
    assert "2027-04-13T19:00" in chor
    sport = [x[1] for x in after if x[0] == "Frühsport"]
    assert sport == ["2026-10-20T07:30", "2026-10-27T07:30", "2026-11-03T07:30", "2026-11-10T07:30"]   # Umstellung 25.10.
    assert ("Spät", "2026-12-01T23:00", "2026-12-01T23:45", "Bahnhof", "Notiz; mit, Zeichen") in after   # richtiger Tag
    assert ("Urlaub", "2026-12-24", "2026-12-26", "", "") in after


def test_second_import_no_duplicates(client, admin_headers, fam) -> None:
    _make(client, admin_headers, fam["quelle"])
    data = client.get(f"{PREFIX}/export.ics", headers=admin_headers, params={"calendar_id": fam["quelle"]}).content
    _import(client, admin_headers, fam["ziel"], data)
    rows_first, view_first = _count(fam["ziel"]), _view(client, admin_headers, fam["ziel"])
    r = _import(client, admin_headers, fam["ziel"], data)
    assert r.json()["neu"] <= 2 and r.json()["aktualisiert"] == 4          # 4 Stammtermine aktualisiert; Ausnahmen neu angelegt
    assert _count(fam["ziel"]) == rows_first
    assert _view(client, admin_headers, fam["ziel"]) == view_first


def test_gegenprobe_without_upsert_duplicates(client, admin_headers, fam, monkeypatch) -> None:
    """Ohne Abgleich über die UID würde der zweite Import verdoppeln – der Test oben misst also wirklich."""
    from backend import ics_import

    _make(client, admin_headers, fam["quelle"])
    data = client.get(f"{PREFIX}/export.ics", headers=admin_headers, params={"calendar_id": fam["quelle"]}).content
    real = ics_import.import_events

    def no_lookup(conn, calendar_id, user_id, parsed):
        for p in parsed.events:                                       # UID pro Lauf umbenennen = Abgleich ausgeschaltet
            p.uid = p.uid + "-" + str(conn.execute("SELECT COUNT(*) FROM module_familie_events").fetchone()[0])
        return real(conn, calendar_id, user_id, parsed)

    _import(client, admin_headers, fam["ziel"], data)
    first = _count(fam["ziel"])
    monkeypatch.setattr(ics_import, "import_events", no_lookup)
    _import(client, admin_headers, fam["ziel"], data)
    assert _count(fam["ziel"]) > first


def test_private_events_of_others_not_in_roundtrip(client, admin_headers, mama_headers, fam) -> None:
    client.post(f"{PREFIX}/persons", headers=admin_headers,
                json={"name": "Mama", "color": "#ff8800", "user_id": USERS["mama"][0]})
    client.post(f"{PREFIX}/events", headers=mama_headers, json={
        "calendar_id": fam["quelle"], "title": "Geschenk", "visibility": "private",
        "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00"})
    data = client.get(f"{PREFIX}/export.ics", headers=admin_headers).content
    assert b"Geschenk" not in data
    _import(client, admin_headers, fam["ziel"], data)
    assert _count(fam["ziel"]) == 0
