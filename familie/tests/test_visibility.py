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


# --- Security-Review 503d0981 (sollte): private Termine verwaisen nicht ---------------------------------------

def test_unlink_hands_private_events_to_the_person(client, mama_headers, admin_headers, family) -> None:
    """Konto wird getrennt: Mamas privater Termin wird „Nur Beteiligte“ mit Mama – nicht verwaist, nicht öffentlich."""
    _make(client, mama_headers, family, "Geschenk", "private")
    r = client.put(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers, json={"unlink": True})
    assert r.status_code == 200, r.text
    assert _titles(client, headers("opa")) == []                       # weiterhin nicht für alle
    assert _titles(client, admin_headers) == []                        # auch nicht für den Admin


def test_unlink_then_relink_owner_sees_event_again(client, mama_headers, admin_headers, family) -> None:
    eid = _make(client, mama_headers, family, "Geschenk", "private")
    client.put(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers, json={"unlink": True})
    client.put(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers, json={"user_id": USERS["mama"][0]})
    assert _titles(client, mama_headers) == ["Geschenk"]
    assert client.get(f"{PREFIX}/events/{eid}", headers=mama_headers).json()["visibility"] == "participants"


def test_deleting_person_makes_private_events_findable(client, mama_headers, admin_headers, family) -> None:
    """Person gelöscht: der private Termin wird „Alle“, damit die Familie ihn findet und aufräumen kann."""
    _make(client, mama_headers, family, "Geschenk", "private")
    assert client.delete(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers).status_code == 204
    assert _titles(client, headers("opa")) == ["Geschenk"]


def test_gegenprobe_without_handover_private_event_is_orphaned(client, mama_headers, admin_headers, family,
                                                               monkeypatch) -> None:
    from backend import persons

    monkeypatch.setattr(persons, "_hand_over_private", lambda *a, **k: None)
    _make(client, mama_headers, family, "Geschenk", "private")
    client.delete(f"{PREFIX}/persons/{family['mama']}", headers=admin_headers)
    assert _titles(client, headers("opa")) == []                       # ohne Übergabe: verwaist, für niemanden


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
