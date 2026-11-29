"""ICS-Export: nur Sichtbares, Serien, Ausnahmen, ganztägig, Zeitzone."""
from __future__ import annotations

import pytest
from conftest import PREFIX, USERS
from icalendar import Calendar


@pytest.fixture
def fam(client, admin_headers):
    for name, user in (("Papa", USERS["admin"][0]), ("Mama", USERS["mama"][0])):
        assert client.post(f"{PREFIX}/persons", headers=admin_headers,
                           json={"name": name, "color": "#336699", "user_id": user}).status_code == 201
    return client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Familie"}).json()["id"]


def _ev(client, who, cal, title, **kw):
    body = {"calendar_id": cal, "title": title, "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00", **kw}
    r = client.post(f"{PREFIX}/events", headers=who, json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _export(client, who, **params):
    r = client.get(f"{PREFIX}/export.ics", headers=who, params=params)
    assert r.status_code == 200, r.text
    return r


def _summaries(r) -> list[str]:
    return sorted(str(e["SUMMARY"]) for e in Calendar.from_ical(r.content).walk("VEVENT"))


def test_headers(client, admin_headers, fam) -> None:
    _ev(client, admin_headers, fam, "A")
    r = _export(client, admin_headers)
    assert r.headers["content-type"].startswith("text/calendar")
    assert 'filename="familie.ics"' in r.headers["content-disposition"]
    assert r.content.startswith(b"BEGIN:VCALENDAR")


def test_lone_cr_cannot_inject_properties(client, admin_headers, fam) -> None:
    # Security-Review 5720e333: ein einzelnes CR übersteht das ICS-Escaping und wäre beim Empfänger ein Zeilenende.
    _ev(client, admin_headers, fam, "Arzt\rATTENDEE;RSVP=TRUE:mailto:x@evil.example", location="Ort\rURL:http://evil.example",
        note="Notiz\r\nzweite\rdritte")
    raw = _export(client, admin_headers).content
    assert b"\r" not in raw.replace(b"\r\n", b"")
    for line in raw.split(b"\r\n"):
        assert not line.startswith((b"ATTENDEE", b"URL:"))


def test_private_and_participants_of_others_not_exported(client, admin_headers, mama_headers, fam) -> None:
    _ev(client, mama_headers, fam, "Geschenk", visibility="private")
    _ev(client, mama_headers, fam, "Nur Mama", visibility="participants")
    _ev(client, mama_headers, fam, "Für alle", visibility="all")
    assert _summaries(_export(client, admin_headers)) == ["Für alle"]            # Admin sieht nichts Fremdes
    assert _summaries(_export(client, mama_headers)) == ["Für alle", "Geschenk", "Nur Mama"]


def test_gegenprobe_without_filter_leaks(client, admin_headers, mama_headers, fam, monkeypatch) -> None:
    """Ohne Sichtbarkeitsfilter wäre der private Termin im Export – der Test oben schützt also wirklich."""
    from backend import ics_export

    _ev(client, mama_headers, fam, "Geschenk", visibility="private")
    monkeypatch.setattr(ics_export, "visible_sql", lambda user_id: ("1 = 1", ()))
    assert "Geschenk" in _summaries(_export(client, admin_headers))


def test_unlinked_user_gets_403(client, admin_headers, fremd_headers, fam) -> None:
    assert client.get(f"{PREFIX}/export.ics", headers=fremd_headers).status_code == 403


def test_calendar_filter_and_unknown_calendar(client, admin_headers, fam) -> None:
    other = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Arzt"}).json()["id"]
    _ev(client, admin_headers, fam, "Familientermin")
    _ev(client, admin_headers, other, "Arzttermin")
    assert _summaries(_export(client, admin_headers, calendar_id=other)) == ["Arzttermin"]
    assert _summaries(_export(client, admin_headers)) == ["Arzttermin", "Familientermin"]
    assert client.get(f"{PREFIX}/export.ics", headers=admin_headers, params={"calendar_id": 99999}).status_code == 404


def test_series_all_day_and_zone(client, admin_headers, fam) -> None:
    s = _ev(client, admin_headers, fam, "Chor", rrule="FREQ=WEEKLY;BYDAY=TU;UNTIL=20261231",
            start_local="2026-10-20T19:00", end_local="2026-10-20T20:00")
    _ev(client, admin_headers, fam, "Urlaub", all_day=True, start_date="2026-12-24", end_date="2026-12-26",
        start_local=None, end_local=None)
    key = "2026-10-27T19:00:00"
    assert client.post(f"{PREFIX}/events/{s['id']}/occurrences/{key}/cancel", headers=admin_headers).status_code == 200
    key2 = "2026-11-03T19:00:00"
    assert client.put(f"{PREFIX}/events/{s['id']}/occurrences/{key2}", headers=admin_headers,
                      json={"start_local": "2026-11-03T20:00", "end_local": "2026-11-03T21:00"}).status_code == 200
    text = _export(client, admin_headers).content.decode()
    cal = Calendar.from_ical(text)
    evs = list(cal.walk("VEVENT"))
    chor = [e for e in evs if str(e["SUMMARY"]) == "Chor"]
    master = next(e for e in chor if "RECURRENCE-ID" not in e)
    assert "BYDAY=TU" in master["RRULE"].to_ical().decode() and "UNTIL=20261231T225959Z" in master["RRULE"].to_ical().decode()
    assert "DTSTART;TZID=Europe/Berlin:20261020T190000" in text                  # Zeit mit TZID der Familie
    assert "EXDATE;TZID=Europe/Berlin:20261027T190000" in text                   # abgesagt
    moved = next(e for e in chor if "RECURRENCE-ID" in e)
    assert moved["UID"] == master["UID"] and moved.decoded("DTSTART").hour == 20
    assert "BEGIN:VTIMEZONE" in text and "TZID:Europe/Berlin" in text
    assert "DTSTART;VALUE=DATE:20261224" in text and "DTEND;VALUE=DATE:20261227" in text   # Ende ausschließlich
