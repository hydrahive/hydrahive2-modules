"""Abo-Kalender anlegen/ändern (nur Admins), Adresse prüfen (SSRF), Abo-Termine nur lesend."""
from __future__ import annotations

import pytest
from conftest import PREFIX, USERS

GOOD = "https://calendar.google.com/calendar/ical/abc/private-xyz/basic.ics"


@pytest.fixture
def fam(client, admin_headers):
    for name, user in (("Papa", USERS["admin"][0]), ("Mama", USERS["mama"][0])):
        client.post(f"{PREFIX}/persons", headers=admin_headers, json={"name": name, "color": "#336699", "user_id": user})


def _abo(client, h, url, **kw):
    return client.post(f"{PREFIX}/calendars", headers=h, json={"name": "Abo", "kind": "subscription", "url": url, **kw})


def test_admin_creates_subscription(client, admin_headers, fam) -> None:
    r = _abo(client, admin_headers, GOOD)
    assert r.status_code == 201, r.text
    assert r.json()["kind"] == "subscription" and r.json()["url"] == GOOD and r.json()["last_error"] is None


def test_secret_url_only_for_admins(client, admin_headers, mama_headers, fam) -> None:
    # Security-Review d09d1415: Googles „geheime Adresse“ ist ein Zugangs-Token – Mitglieder bekommen sie nie.
    secret = "https://calendar.google.com/calendar/ical/x%40gmail.com/private-TOKEN123/basic.ics"
    cid = _abo(client, admin_headers, secret).json()["id"]
    mine = [c for c in client.get(f"{PREFIX}/calendars", headers=mama_headers).json() if c["id"] == cid]
    assert mine and mine[0]["kind"] == "subscription" and mine[0]["url"] is None
    assert "TOKEN123" not in client.get(f"{PREFIX}/calendars", headers=mama_headers).text
    adm = [c for c in client.get(f"{PREFIX}/calendars", headers=admin_headers).json() if c["id"] == cid]
    assert adm[0]["url"] == secret


def test_non_admin_cannot_create_or_change_subscription(client, admin_headers, mama_headers, fam) -> None:
    r = _abo(client, mama_headers, GOOD)
    assert r.status_code == 403 and r.json()["detail"]["code"] == "admin_only"
    cid = _abo(client, admin_headers, GOOD).json()["id"]
    assert client.put(f"{PREFIX}/calendars/{cid}", headers=mama_headers, json={"url": GOOD + "2"}).status_code == 403
    assert client.delete(f"{PREFIX}/calendars/{cid}", headers=mama_headers).status_code == 403
    assert client.get(f"{PREFIX}/calendars", headers=admin_headers).json()[0]["url"] == GOOD


@pytest.mark.parametrize("raw,want", [
    ("webcal://calendar.google.com/a.ics", "https://calendar.google.com/a.ics"),
    ("WEBCAL://p01-caldav.icloud.com/published/2/abc", "https://p01-caldav.icloud.com/published/2/abc"),
    ("webcals://example.org/x.ics", "https://example.org/x.ics"),
])
def test_webcal_becomes_https(client, admin_headers, fam, raw, want) -> None:
    r = _abo(client, admin_headers, raw)
    assert r.status_code == 201, r.text
    assert r.json()["url"] == want


BAD = [
    ("http://example.org/a.ics", "url_not_https"),
    ("file:///etc/passwd", "url_not_https"),
    ("ftp://example.org/a.ics", "url_not_https"),
    ("gopher://example.org/", "url_not_https"),
    ("https://127.0.0.1/a.ics", "url_blocked"),
    ("https://localhost/a.ics", "url_blocked"),
    ("https://192.168.1.1/a.ics", "url_blocked"),
    ("https://10.0.0.5/a.ics", "url_blocked"),
    ("https://169.254.169.254/latest/meta-data", "url_blocked"),
    ("https://[::1]/a.ics", "url_blocked"),
    ("https://user:pw@example.org/a.ics", "url_invalid"),
    ("https:///a.ics", "url_invalid"),
    ("https://example.org:99999/a.ics", "url_invalid"),
    ("webcal://127.0.0.1/a.ics", "url_blocked"),
    ("   ", "url_invalid"),
]


@pytest.mark.parametrize("url,code", BAD)
def test_bad_urls_rejected_when_saving(client, admin_headers, fam, url, code) -> None:
    r = _abo(client, admin_headers, url)
    assert r.status_code == 400 and r.json()["detail"]["code"] == code, (url, r.text)
    assert client.get(f"{PREFIX}/calendars", headers=admin_headers).json() == []        # nichts gespeichert


def test_url_longer_than_2048_rejected(client, admin_headers, fam) -> None:
    assert _abo(client, admin_headers, "https://example.org/" + "a" * 2100).status_code == 422     # Modell-Grenze
    from backend.abo_url import normalize_url
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as e:                                                    # und im Baustein selbst
        normalize_url("https://example.org/" + "a" * 2100)
    assert e.value.detail["code"] == "url_invalid"


def test_bad_url_rejected_on_update_too(client, admin_headers, fam) -> None:
    cid = _abo(client, admin_headers, GOOD).json()["id"]
    r = client.put(f"{PREFIX}/calendars/{cid}", headers=admin_headers, json={"url": "https://127.0.0.1/x"})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "url_blocked"
    r = client.put(f"{PREFIX}/calendars/{cid}", headers=admin_headers, json={"url": "webcal://example.org/n.ics"})
    assert r.json()["url"] == "https://example.org/n.ics"


def test_url_not_for_local_calendars_and_subscription_needs_url(client, admin_headers, fam) -> None:
    r = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "L", "url": GOOD})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "url_not_allowed"
    local = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "L"}).json()["id"]
    r = client.put(f"{PREFIX}/calendars/{local}", headers=admin_headers, json={"url": GOOD})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "url_not_allowed"
    assert _abo(client, admin_headers, "").status_code == 400


def test_gegenprobe_without_ssrf_check_internal_url_is_saved(client, admin_headers, fam, monkeypatch) -> None:
    """Ohne die Kern-Prüfung würde eine interne Adresse gespeichert – die Tests oben fangen das also wirklich ab."""
    from backend import abo_url

    monkeypatch.setattr(abo_url, "validate_outbound_url", lambda url: None)
    assert _abo(client, admin_headers, "https://127.0.0.1/a.ics").status_code == 201


def _abo_event(cid: int) -> int:
    from hydrahive.db.connection import db

    with db() as conn:
        return conn.execute(
            "INSERT INTO module_familie_events(uid,calendar_id,title,start_utc,end_utc,visibility,created_by_user_id,rrule) "
            "VALUES('u1',?,'Ferien','2026-12-01T09:00:00Z','2026-12-01T10:00:00Z','all','system:abo','FREQ=DAILY')",
            (cid,)).lastrowid


def test_subscription_events_read_only(client, admin_headers, mama_headers, fam) -> None:
    cid = _abo(client, admin_headers, GOOD).json()["id"]
    eid = _abo_event(cid)
    body = {"calendar_id": cid, "title": "X", "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00"}
    key = "2026-12-02T10:00:00"
    for who in (admin_headers, mama_headers):
        for r in (
            client.post(f"{PREFIX}/events", headers=who, json=body),
            client.put(f"{PREFIX}/events/{eid}", headers=who, json={"title": "neu"}),
            client.delete(f"{PREFIX}/events/{eid}", headers=who),
            client.put(f"{PREFIX}/events/{eid}/occurrences/{key}", headers=who, json={"title": "n"}),
            client.post(f"{PREFIX}/events/{eid}/occurrences/{key}/cancel", headers=who),
            client.delete(f"{PREFIX}/events/{eid}/occurrences/{key}", headers=who),
        ):
            assert r.status_code == 409 and r.json()["detail"]["code"] == "subscription_read_only", r.text
    # sichtbar für alle (Familie), aber unverändert
    got = client.get(f"{PREFIX}/events", headers=mama_headers, params={"von": "2026-12-01", "bis": "2026-12-03"}).json()
    assert [e["title"] for e in got["events"]] == ["Ferien", "Ferien"]


def test_move_event_into_subscription_calendar_rejected(client, admin_headers, fam) -> None:
    cid = _abo(client, admin_headers, GOOD).json()["id"]
    local = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "L"}).json()["id"]
    e = client.post(f"{PREFIX}/events", headers=admin_headers, json={
        "calendar_id": local, "title": "E", "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00"}).json()
    r = client.put(f"{PREFIX}/events/{e['id']}", headers=admin_headers, json={"calendar_id": cid})
    assert r.status_code == 409 and r.json()["detail"]["code"] == "subscription_read_only"


def test_gegenprobe_without_read_only_guard_abo_event_changes(client, admin_headers, fam, monkeypatch) -> None:
    """Ohne die Sperre ließe sich ein Abo-Termin ändern – sofern man „Ersteller“ wäre."""
    from backend import events

    cid = _abo(client, admin_headers, GOOD).json()["id"]
    eid = _abo_event(cid)
    from hydrahive.db.connection import db

    with db() as conn:
        conn.execute("UPDATE module_familie_events SET created_by_user_id = ? WHERE id = ?", (USERS["admin"][0], eid))
    monkeypatch.setattr(events, "_not_subscription", lambda conn, row: None)
    assert client.put(f"{PREFIX}/events/{eid}", headers=admin_headers, json={"title": "geändert"}).status_code == 200
