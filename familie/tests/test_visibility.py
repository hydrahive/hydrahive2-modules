"""Sichtbarkeit im Backend (Zieldokument familie-kalender.md, F4).

Familie: Papa (= admin, mit Konto), Mama (mit Konto), Oma (ohne Konto), Opa (mit Konto `opa`). `fremd` ist nicht
verknüpft. Jeder Fall hat eine Gegenprobe: Mit abgeschaltetem Filter (Fixture `no_filter`) muss der Test rot werden.
"""
from __future__ import annotations

import pytest
from conftest import PREFIX, USERS, headers


@pytest.fixture
def family(client, admin_headers):
    ids = {}
    for key, name, user in (("papa", "Papa", USERS["admin"][0]), ("mama", "Mama", USERS["mama"][0]),
                            ("oma", "Oma", None), ("opa", "Opa", USERS["opa"][0])):
        r = client.post(f"{PREFIX}/persons", headers=admin_headers, json={"name": name, "color": "#336699", "user_id": user})
        assert r.status_code == 201, r.text
        ids[key] = r.json()["id"]
    ids["cal"] = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Familie"}).json()["id"]
    return ids


@pytest.fixture
def no_filter(monkeypatch):
    """Gegenprobe: Sichtbarkeitsfilter ausschalten – alles ist für alle sichtbar."""
    from backend import events_query

    monkeypatch.setattr(events_query, "visible_sql", lambda user_id: ("1 = 1", ()))


def _make(client, who, family, title, visibility, persons=()):
    r = client.post(f"{PREFIX}/events", headers=who, json={
        "calendar_id": family["cal"], "title": title, "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00",
        "visibility": visibility, "person_ids": [family[p] for p in persons]})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _titles(client, who):
    r = client.get(f"{PREFIX}/events", headers=who, params={"von": "2026-12-01", "bis": "2026-12-02"})
    assert r.status_code == 200, r.text
    return sorted(e["title"] for e in r.json()["events"])


def test_private_only_creator_even_admin_cannot_see(client, mama_headers, admin_headers, family) -> None:
    eid = _make(client, mama_headers, family, "Geschenk", "private")
    assert _titles(client, mama_headers) == ["Geschenk"]
    assert _titles(client, admin_headers) == []                                                 # Admin hebt nichts auf
    assert client.get(f"{PREFIX}/events/{eid}", headers=admin_headers).status_code == 404       # nicht einmal „gibt es“
    assert client.put(f"{PREFIX}/events/{eid}", headers=admin_headers, json={"title": "x"}).status_code == 404
    assert client.delete(f"{PREFIX}/events/{eid}", headers=admin_headers).status_code == 404
    assert client.get(f"{PREFIX}/events/{eid}", headers=mama_headers).status_code == 200


def test_private_gegenprobe_without_filter_is_red(client, mama_headers, admin_headers, family, no_filter) -> None:
    _make(client, mama_headers, family, "Geschenk", "private")
    assert _titles(client, admin_headers) == ["Geschenk"]      # ohne Filter sähe der Admin es: der Test oben wäre rot


def test_participants_creator_and_linked_persons_only(client, mama_headers, admin_headers, family) -> None:
    opa = headers("opa")
    _make(client, mama_headers, family, "Arzt Oma", "participants", persons=["oma", "papa"])
    assert _titles(client, mama_headers) == ["Arzt Oma"]       # Ersteller
    assert _titles(client, admin_headers) == ["Arzt Oma"]      # Papa ist beteiligt (verknüpftes Konto)
    assert _titles(client, opa) == []                           # in der Familie, aber nicht beteiligt


def test_participants_oma_without_account_gives_nobody_access(client, mama_headers, admin_headers, family) -> None:
    _make(client, mama_headers, family, "Nur Oma", "participants", persons=["oma"])
    assert _titles(client, mama_headers) == ["Nur Oma"]        # nur der Ersteller
    assert _titles(client, admin_headers) == []                 # auch der Admin nicht
    assert _titles(client, headers("opa")) == []


def test_participants_gegenprobe_without_filter_is_red(client, mama_headers, family, no_filter) -> None:
    _make(client, mama_headers, family, "Arzt Oma", "participants", persons=["oma"])
    assert _titles(client, headers("opa")) == ["Arzt Oma"]


def test_all_visible_to_every_linked_member_but_not_to_strangers(client, mama_headers, admin_headers, family) -> None:
    _make(client, mama_headers, family, "Grillen", "all")
    for who in (mama_headers, admin_headers, headers("opa")):
        assert _titles(client, who) == ["Grillen"]
    r = client.get(f"{PREFIX}/events", headers=headers("fremd"), params={"von": "2026-12-01", "bis": "2026-12-02"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "nicht_verknuepft"


def test_beteiligung_change_changes_access(client, mama_headers, family) -> None:
    eid = _make(client, mama_headers, family, "Wechsel", "participants", persons=["oma"])
    opa = headers("opa")
    assert _titles(client, opa) == []
    client.put(f"{PREFIX}/events/{eid}", headers=mama_headers, json={"person_ids": [family["oma"], family["opa"]]})
    assert _titles(client, opa) == ["Wechsel"]
    client.put(f"{PREFIX}/events/{eid}", headers=mama_headers, json={"visibility": "private"})
    assert _titles(client, opa) == []


def test_series_exceptions_follow_the_master(client, mama_headers, admin_headers, family) -> None:
    ser = client.post(f"{PREFIX}/events", headers=mama_headers, json={
        "calendar_id": family["cal"], "title": "Privat-Serie", "start_local": "2026-12-07T16:00",
        "end_local": "2026-12-07T17:00", "visibility": "private", "rrule": "FREQ=WEEKLY;COUNT=3"}).json()
    client.put(f"{PREFIX}/events/{ser['id']}/occurrences/2026-12-14T16:00:00", headers=mama_headers,
               json={"start_local": "2026-12-15T18:00", "end_local": "2026-12-15T19:00"})
    params = {"von": "2026-12-01", "bis": "2027-01-31"}
    assert len(client.get(f"{PREFIX}/events", headers=mama_headers, params=params).json()["events"]) == 3
    assert client.get(f"{PREFIX}/events", headers=admin_headers, params=params).json()["events"] == []   # auch die verschobene
    url = f"{PREFIX}/events/{ser['id']}/occurrences/2026-12-21T16:00:00"
    assert client.post(url + "/cancel", headers=admin_headers).status_code == 404


def test_unlinked_admin_sees_nothing_and_cannot_create(client, family) -> None:
    """Ein Admin, der nicht in der Personenliste steht, ist kein Familienmitglied: keine Termine, keine neuen."""
    h = headers("boss")                            # Konto existiert, ist aber keiner Person zugeordnet
    r = client.get(f"{PREFIX}/events", headers=h, params={"von": "2026-12-01", "bis": "2026-12-02"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "nicht_verknuepft"
    r = client.post(f"{PREFIX}/events", headers=h, json={
        "calendar_id": family["cal"], "title": "x", "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00"})
    assert r.status_code == 403 and r.json()["detail"]["code"] == "nicht_verknuepft"
    assert client.get(f"{PREFIX}/events/1", headers=h).status_code == 403


def test_unlinked_user_cannot_use_any_event_route(client, mama_headers, family) -> None:
    eid = _make(client, mama_headers, family, "Grillen", "all")
    h = headers("fremd")
    calls = [
        client.get(f"{PREFIX}/events/{eid}", headers=h),
        client.put(f"{PREFIX}/events/{eid}", headers=h, json={"title": "x"}),
        client.delete(f"{PREFIX}/events/{eid}", headers=h),
        client.post(f"{PREFIX}/events/{eid}/occurrences/2026-12-01T10:00:00/cancel", headers=h),
    ]
    assert [c.status_code for c in calls] == [403, 403, 403, 403]
    assert all(c.json()["detail"]["code"] == "nicht_verknuepft" for c in calls)
    assert client.get(f"{PREFIX}/events/{eid}", headers=mama_headers).status_code == 200      # Gegenprobe


def test_events_need_login(client) -> None:
    assert client.get(f"{PREFIX}/events", params={"von": "2026-12-01", "bis": "2026-12-02"}).status_code == 401


# --- Security-Review bf630da8 (muss): privat bleibt privat – auch beim Trennen, Umhängen und Löschen ----------
# Private Termine hängen am Konto (created_by_user_id). Verwaltungsaktionen eines Admins geben sie nie frei.

def test_admin_unlink_and_relink_to_other_account_does_not_reveal_private(client, mama_headers, admin_headers,
                                                                          family, fremd_headers) -> None:
    """PoC aus dem Review: Mamas Person trennen und an ein fremdes Konto hängen → das fremde Konto sieht nichts."""
    _make(client, mama_headers, family, "Onkologe", "private")
    assert client.put(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers, json={"unlink": True}).status_code == 200
    r = client.put(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers, json={"user_id": USERS["fremd"][0]})
    assert r.status_code == 200, r.text
    assert _titles(client, fremd_headers) == []
    assert _titles(client, admin_headers) == []


def test_admin_deleting_person_does_not_reveal_private(client, mama_headers, admin_headers, family) -> None:
    """PoC aus dem Review: Mamas Person löschen → weder Admin noch Familie sehen den privaten Termin."""
    _make(client, mama_headers, family, "Onkologe", "private")
    assert client.delete(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers).status_code == 204
    assert _titles(client, admin_headers) == []
    assert _titles(client, headers("opa")) == []


def test_relinking_the_same_account_brings_private_events_back(client, mama_headers, admin_headers, family) -> None:
    eid = _make(client, mama_headers, family, "Onkologe", "private")
    client.put(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers, json={"unlink": True})
    client.put(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers, json={"user_id": USERS["mama"][0]})
    assert _titles(client, mama_headers) == ["Onkologe"]
    assert client.get(f"{PREFIX}/events/{eid}", headers=mama_headers).json()["visibility"] == "private"


def test_gegenprobe_opening_private_on_delete_would_leak(client, mama_headers, admin_headers, family) -> None:
    """Gegenprobe: würde Löschen die Termine öffnen (frühere Fassung), sähe der Admin „Onkologe“."""
    from hydrahive.db.connection import db

    _make(client, mama_headers, family, "Onkologe", "private")
    client.delete(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers)
    with db() as conn:
        conn.execute("UPDATE module_familie_events SET visibility = 'all' WHERE title = 'Onkologe'")
    assert _titles(client, admin_headers) == ["Onkologe"]


# --- Security-Review bf630da8 (sollte): Kalender löschen vernichtet keine fremden Termine ----------------------

def test_member_cannot_delete_calendar_with_foreign_events(client, mama_headers, family) -> None:
    _make(client, mama_headers, family, "Onkologe", "private")
    r = client.delete(f"{PREFIX}/calendars/{family['cal']}", headers=headers("opa"))
    assert r.status_code == 409 and "calendar_has_foreign_events" in r.text
    assert _titles(client, mama_headers) == ["Onkologe"]


def test_owner_can_delete_calendar_with_only_own_events(client, mama_headers, admin_headers, family) -> None:
    cal = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Mamas"}).json()["id"]
    r = client.post(f"{PREFIX}/events", headers=mama_headers, json={
        "calendar_id": cal, "title": "Eigen", "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00"})
    assert r.status_code == 201
    assert client.delete(f"{PREFIX}/calendars/{cal}", headers=mama_headers).status_code == 204


# --- Security-Review 503d0981 (sollte): nur bekannte Zeitzonen -------------------------------------------------

# „posixrules“ und „right/…“ lädt zoneinfo zwar, sie stehen aber nicht in available_timezones() – genau die fängt
# erst die neue Prüfung ab (Gegenprobe rot); die übrigen lehnt ZoneInfo ohnehin ab.
@pytest.mark.parametrize("tzid", ["posixrules", "right/Europe/Berlin", "../../etc/passwd", "Mars/Olympus",
                                  "Europe/Berlin\n", ""])
def test_unknown_tzid_is_rejected(client, mama_headers, family, tzid) -> None:
    r = client.post(f"{PREFIX}/events", headers=mama_headers, json={
        "calendar_id": family["cal"], "title": "x", "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00",
        "tzid": tzid or "Nirgendwo/Nix"})
    assert r.status_code == 400 and "tzid_invalid" in r.text


def test_known_tzid_is_accepted(client, mama_headers, family) -> None:
    r = client.post(f"{PREFIX}/events", headers=mama_headers, json={
        "calendar_id": family["cal"], "title": "x", "start_local": "2026-12-01T10:00", "end_local": "2026-12-01T11:00",
        "tzid": "America/New_York"})
    assert r.status_code == 201, r.text
