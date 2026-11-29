"""Wand der Vitrine (Etappe 2a, W1): nur Termine „Alle“ von heute und morgen, nur Uhrzeit, Titel und Farben.

Gegenprobe: Mit abgeschaltetem Filter (`wall.ALL_ONLY_SQL = "1 = 1"`) muss der Test rot werden.
"""
from __future__ import annotations

from datetime import datetime, timezone

import pytest
from conftest import PREFIX, USERS

from backend import wall

MONTAG = datetime(2026, 12, 7, 8, 0, tzinfo=timezone.utc)      # Berlin: 9:00 am Montag, 7.12.2026
ALLOWED_KEYS = {"all_day", "time", "title", "colors"}


@pytest.fixture
def family(client, admin_headers):
    ids = {}
    for key, name, color, user in (("papa", "Papa", "#3366ff", USERS["admin"][0]), ("mama", "Mama", "#ff8800", USERS["mama"][0]),
                                   ("oma", "Oma", "#22aa66", None)):
        r = client.post(f"{PREFIX}/persons", headers=admin_headers, json={"name": name, "color": color, "user_id": user})
        assert r.status_code == 201, r.text
        ids[key] = r.json()["id"]
    ids["cal"] = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Geheimer Kalender", "color": "#888888"}).json()["id"]
    return ids


def _make(client, who, family, title="Termin", start="2026-12-07T10:00", end="2026-12-07T11:00", **kw):
    r = client.post(f"{PREFIX}/events", headers=who, json={"calendar_id": family["cal"], "title": title, "start_local": start,
                                                           "end_local": end, "visibility": "all", **kw})
    assert r.status_code == 201, r.text
    return r.json()


def _titles(data, day="today"):
    return [i["title"] for i in data[day]]


def test_only_all_events_private_and_participants_missing(client, mama_headers, admin_headers, family) -> None:
    _make(client, mama_headers, family, "Zahnarzt Mama", visibility="private")
    _make(client, mama_headers, family, "Arzt Oma", visibility="participants", person_ids=[family["oma"]])
    _make(client, mama_headers, family, "Kindergeburtstag", visibility="all")
    data = wall.wall_today(MONTAG)
    assert _titles(data) == ["Kindergeburtstag"]
    assert "Zahnarzt" not in repr(data) and "Arzt Oma" not in repr(data)       # auch nicht als Platzhalter oder in „more“
    assert data["more"] == {"today": 0, "tomorrow": 0}


def test_gegenprobe_without_filter_private_events_show_up(client, mama_headers, family, monkeypatch) -> None:
    _make(client, mama_headers, family, "Zahnarzt Mama", visibility="private")
    _make(client, mama_headers, family, "Arzt Oma", visibility="participants", person_ids=[family["oma"]])
    monkeypatch.setattr(wall, "ALL_ONLY_SQL", "1 = 1")
    assert sorted(_titles(wall.wall_today(MONTAG))) == ["Arzt Oma", "Zahnarzt Mama"]     # ohne Filter wäre der Test oben rot


def test_output_has_only_allowed_fields_no_place_note_calendar_names(client, mama_headers, family) -> None:
    _make(client, mama_headers, family, "Augenarzt", location="Praxis Dr. Geheim, Hauptstr. 1", note="Versichertenkarte mitnehmen",
          person_ids=[family["oma"], family["mama"]])
    data = wall.wall_today(MONTAG)
    assert set(data) == {"today", "tomorrow", "more", "timezone"} and data["timezone"] == "Europe/Berlin"
    item = data["today"][0]
    assert set(item) == ALLOWED_KEYS
    assert item == {"all_day": False, "time": "10:00", "title": "Augenarzt", "colors": ["#ff8800", "#22aa66"]}       # Reihenfolge der Personenliste
    text = repr(data)
    for secret in ("Praxis", "Hauptstr", "Versichertenkarte", "Geheimer Kalender", "Oma", "Mama", "Papa"):
        assert secret not in text, secret


def test_color_without_person_is_event_or_calendar_color(client, mama_headers, family) -> None:
    _make(client, mama_headers, family, "Ohne Person")
    _make(client, mama_headers, family, "Eigene Farbe", start="2026-12-07T12:00", end="2026-12-07T13:00", color="#abcdef")
    got = {i["title"]: i["colors"] for i in wall.wall_today(MONTAG)["today"]}
    assert got == {"Ohne Person": ["#888888"], "Eigene Farbe": ["#abcdef"]}


def test_today_and_tomorrow_sorted_allday_first_and_other_days_missing(client, mama_headers, family) -> None:
    _make(client, mama_headers, family, "Spät", start="2026-12-07T18:00", end="2026-12-07T19:00")
    _make(client, mama_headers, family, "Früh", start="2026-12-07T07:30", end="2026-12-07T08:00")
    _make(client, mama_headers, family, "Ferientag", all_day=True, start_date="2026-12-07", end_date="2026-12-08", start_local=None, end_local=None)
    _make(client, mama_headers, family, "Morgen früh", start="2026-12-08T08:00", end="2026-12-08T09:00")
    _make(client, mama_headers, family, "Übermorgen", start="2026-12-09T08:00", end="2026-12-09T09:00")
    _make(client, mama_headers, family, "Gestern", start="2026-12-06T08:00", end="2026-12-06T09:00")
    data = wall.wall_today(MONTAG)
    assert _titles(data) == ["Ferientag", "Früh", "Spät"]
    assert _titles(data, "tomorrow") == ["Ferientag", "Morgen früh"]       # mehrtägig ganztägig: auch morgen
    assert data["today"][0]["all_day"] is True and data["today"][0]["time"] is None


def test_series_with_cancelled_and_moved_occurrence(client, mama_headers, family) -> None:
    ev = _make(client, mama_headers, family, "Turnen", start="2026-11-30T16:00", end="2026-11-30T17:00", rrule="FREQ=WEEKLY;COUNT=4")
    assert _titles(wall.wall_today(MONTAG)) == ["Turnen"]                              # Montag 7.12. aus der Serie
    key = "2026-12-07T16:00:00"
    assert client.post(f"{PREFIX}/events/{ev['id']}/occurrences/{key}/cancel", headers=mama_headers).status_code == 200
    assert wall.wall_today(MONTAG)["today"] == []                                      # abgesagt: weg, Serie lebt
    assert _titles(wall.wall_today(datetime(2026, 12, 14, 8, 0, tzinfo=timezone.utc))) == ["Turnen"]


def test_moved_occurrence_shows_on_new_day_with_new_time(client, mama_headers, family) -> None:
    ev = _make(client, mama_headers, family, "Turnen", start="2026-11-30T16:00", end="2026-11-30T17:00", rrule="FREQ=WEEKLY;COUNT=4")
    r = client.put(f"{PREFIX}/events/{ev['id']}/occurrences/2026-12-07T16:00:00", headers=mama_headers,
                   json={"start_local": "2026-12-08T18:00", "end_local": "2026-12-08T19:00", "title": "Turnen (Halle)"})
    assert r.status_code == 200, r.text
    data = wall.wall_today(MONTAG)
    assert data["today"] == []
    assert [(i["time"], i["title"]) for i in data["tomorrow"]] == [("18:00", "Turnen (Halle)")]


def test_midnight_in_family_timezone(client, mama_headers, family) -> None:
    _make(client, mama_headers, family, "Heute Abend", start="2026-12-07T23:30", end="2026-12-07T23:45")
    _make(client, mama_headers, family, "Nach Mitternacht", start="2026-12-08T00:15", end="2026-12-08T00:45")
    vor = wall.wall_today(datetime(2026, 12, 7, 22, 59, tzinfo=timezone.utc))        # Berlin 23:59
    assert _titles(vor) == ["Heute Abend"] and _titles(vor, "tomorrow") == ["Nach Mitternacht"]
    nach = wall.wall_today(datetime(2026, 12, 7, 23, 0, tzinfo=timezone.utc))        # Berlin 00:00 am 8.
    assert _titles(nach) == ["Nach Mitternacht"] and nach["tomorrow"] == []
    # naive Zeit gilt als UTC
    assert _titles(wall.wall_today(datetime(2026, 12, 7, 23, 0))) == ["Nach Mitternacht"]


def test_other_family_timezone_decides_day_and_time(client, mama_headers, family) -> None:
    from hydrahive.db.connection import db

    _make(client, mama_headers, family, "Abend", start="2026-12-07T23:30", end="2026-12-07T23:45")      # Berlin 23:30 = 22:30 UTC
    with db() as conn:
        conn.execute("UPDATE module_familie_settings SET timezone = 'America/New_York' WHERE id = 1")
    try:
        # 23:00 UTC = 18:00 in New York am 7.12. (in Berlin wäre es schon der 8.). Der Termin liegt dort um 17:30 – Uhrzeit der Familie, nicht des Termins.
        data = wall.wall_today(datetime(2026, 12, 7, 23, 0, tzinfo=timezone.utc))
        assert data["timezone"] == "America/New_York"
        assert [(i["time"], i["title"]) for i in data["today"]] == [("17:30", "Abend")] and data["tomorrow"] == []
    finally:
        with db() as conn:
            conn.execute("UPDATE module_familie_settings SET timezone = 'Europe/Berlin' WHERE id = 1")


def test_subscription_events_appear(client, family) -> None:
    from hydrahive.db.connection import db

    with db() as conn:
        cid = conn.execute("INSERT INTO module_familie_calendars(name,color,sichtbar,kind,url) VALUES('Schulferien','#facc15',1,'subscription',"
                           "'https://x.example/a.ics')").lastrowid
        conn.execute("INSERT INTO module_familie_events(uid,calendar_id,title,start_utc,end_utc,visibility,created_by_user_id) "
                     "VALUES('u1',?,'Ferientag','2026-12-07T09:00:00Z','2026-12-07T10:00:00Z','all',?)", (cid, f"abo:{cid}"))
    data = wall.wall_today(MONTAG)
    assert _titles(data) == ["Ferientag"] and "Schulferien" not in repr(data) and "abo:" not in repr(data)


def test_max_per_day_and_title_shortened(client, mama_headers, family) -> None:
    for i in range(11):
        _make(client, mama_headers, family, f"T{i:02d}", start=f"2026-12-07T{8 + i // 2:02d}:{(i % 2) * 30:02d}", end=f"2026-12-07T{8 + i // 2:02d}:{(i % 2) * 30 + 10:02d}")
    _make(client, mama_headers, family, "x" * 200, start="2026-12-08T09:00", end="2026-12-08T10:00")
    data = wall.wall_today(MONTAG)
    assert len(data["today"]) == wall.MAX_PER_DAY == 8 and data["more"]["today"] == 3
    assert [i["title"] for i in data["today"]] == [f"T{i:02d}" for i in range(8)]
    long = data["tomorrow"][0]["title"]
    assert len(long) == wall.MAX_TITLE and long.endswith("…")


def test_no_family_settings_defaults_to_berlin_and_empty_is_fine(client) -> None:
    data = wall.wall_today(MONTAG)
    assert data["today"] == [] and data["tomorrow"] == [] and data["timezone"] == "Europe/Berlin"


def test_found_by_kernel_loader_name_and_callable_like_the_vitrine_does(client, mama_headers, family, monkeypatch) -> None:
    """So findet die Vitrine das Modul (`vitrine/backend/dash_familie.py`): Kern-Loader registriert `hhmod_familie`,
    `hhmod_familie.wall.wall_today` ist ohne Anmeldung aufrufbar und liefert dasselbe wie die Funktion hier."""
    import importlib
    import sys

    from conftest import MODULE_DIR
    from hydrahive.modules.loader import _import_backend

    for name in [n for n in sys.modules if n == "hhmod_familie" or n.startswith("hhmod_familie.")]:
        monkeypatch.delitem(sys.modules, name)
    try:
        _import_backend(MODULE_DIR, "familie")
        assert sys.modules.get("hhmod_familie") is not None
        fn = importlib.import_module("hhmod_familie.wall").wall_today
        _make(client, mama_headers, family, "Zahnarzt", visibility="private")
        _make(client, mama_headers, family, "Fest", visibility="all")
        assert _titles(fn(MONTAG)) == ["Fest"]
    finally:
        for name in [n for n in sys.modules if n == "hhmod_familie" or n.startswith("hhmod_familie.")]:
            sys.modules.pop(name, None)
