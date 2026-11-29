"""Werkzeug familie_termin_anlegen: Standard-Sichtbarkeit, Besitzer beteiligt, Kalender-/Personenprüfung, Rechte."""
from __future__ import annotations

import asyncio
from pathlib import Path

import pytest
from conftest import PREFIX, USERS


def run(args: dict, username: str):
    from backend.tools_write import TOOL
    from hydrahive.tools.base import ToolContext

    ctx = ToolContext(session_id="s", agent_id="a", user_id=username, workspace=Path("/nonexistent"))
    return asyncio.run(TOOL.execute(args, ctx))


@pytest.fixture
def fam(client, admin_headers):
    ids = {}
    for key, name, user in (("papa", "Papa", USERS["admin"][0]), ("mama", "Mama", USERS["mama"][0]),
                            ("oma", "Oma", None), ("opa", "Opa", USERS["opa"][0])):
        ids[key] = client.post(f"{PREFIX}/persons", headers=admin_headers,
                               json={"name": name, "color": "#336699", "user_id": user}).json()["id"]
    ids["cal"] = client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Familie"}).json()["id"]
    return ids


def rows():
    from hydrahive.db.connection import db

    with db() as conn:
        return conn.execute("SELECT * FROM module_familie_events ORDER BY id").fetchall()


def persons_of(event_id: int) -> list[str]:
    from hydrahive.db.connection import db

    with db() as conn:
        return sorted(r["name"] for r in conn.execute(
            "SELECT p.name FROM module_familie_event_persons ep JOIN module_familie_persons p ON p.id = ep.person_id "
            "WHERE ep.event_id = ?", (event_id,)))


BASE = {"titel": "Augenarzt", "start": "2026-12-01 10:00"}


def test_default_participants_owner_is_session_owner_and_participant(client, admin_headers, mama_headers, fam) -> None:
    r = run({**BASE, "personen": ["Oma"], "ort": "Praxis"}, "mama")
    assert r.success, r.error
    (row,) = rows()
    assert (row["visibility"], row["created_by_user_id"], row["location"]) == ("participants", USERS["mama"][0], "Praxis")
    assert persons_of(row["id"]) == ["Mama", "Oma"]                       # genannte Person + Sitzungsbesitzer
    assert (row["start_utc"], row["end_utc"]) == ("2026-12-01T09:00:00Z", "2026-12-01T10:00:00Z")    # 60 min, Berlin
    assert "nur für Beteiligte sichtbar" in r.output
    # Wirkung: Opa (nicht beteiligt) und Admin sehen ihn nicht, Mama sieht ihn
    def titles(h):
        return [e["title"] for e in client.get(f"{PREFIX}/events", headers=h,
                params={"von": "2026-12-01", "bis": "2026-12-02"}).json()["events"]]
    from conftest import headers
    assert titles(mama_headers) == ["Augenarzt"] and titles(admin_headers) == [] and titles(headers("opa")) == []


def test_all_and_private_only_when_explicit(client, admin_headers, mama_headers, fam) -> None:
    assert run({**BASE, "titel": "A", "sichtbarkeit": "alle"}, "mama").success
    assert run({**BASE, "titel": "B", "sichtbarkeit": "privat"}, "mama").success
    assert run({**BASE, "titel": "C", "sichtbarkeit": "nur_beteiligte"}, "mama").success
    assert [r["visibility"] for r in rows()] == ["all", "private", "participants"]
    r = run({**BASE, "sichtbarkeit": "geheim"}, "mama")
    assert not r.success and "sichtbarkeit" in r.error and len(rows()) == 3


def test_unlinked_and_unknown_user_cannot_create(client, admin_headers, fam) -> None:
    r = run(BASE, "fremd")
    assert not r.success and "keiner Person der Familie zugeordnet" in r.error
    assert not run(BASE, "gibt-es-nicht").success and not run(BASE, "").success
    assert rows() == []


def test_unknown_person_gives_clear_error_and_creates_nothing(client, admin_headers, fam) -> None:
    r = run({**BASE, "personen": ["Oma", "Tante Erna"]}, "mama")
    assert not r.success and "Tante Erna" in r.error and "Bekannt:" in r.error and "Oma" in r.error
    assert rows() == []
    assert not run({**BASE, "personen": [""]}, "mama").success
    r = run({**BASE, "personen": "Oma"}, "mama")                                # String statt Liste: klare Ablehnung
    assert not r.success and "Liste" in r.error and rows() == []


def test_calendar_rules_unknown_subscription_and_choice(client, admin_headers, fam) -> None:
    from hydrahive.db.connection import db

    r = run({**BASE, "kalender": "Gibt es nicht"}, "mama")
    assert not r.success and "Bekannt: Familie" in r.error
    with db() as conn:
        conn.execute("INSERT INTO module_familie_calendars(name,color,kind,url) VALUES('Ferien','#112233',"
                     "'subscription','https://example.org/a.ics')")
    r = run({**BASE, "kalender": "Ferien"}, "mama")
    assert not r.success and "Abo" in r.error and rows() == []
    assert run(BASE, "mama").success                                            # nur ein lokaler Kalender → eindeutig
    client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Arzt"})
    r = run({**BASE, "titel": "Zwei"}, "mama")                                  # jetzt zwei lokale → Rückfrage
    assert not r.success and "Kalender angeben" in r.error and "Arzt" in r.error
    assert run({**BASE, "titel": "Zwei", "kalender": "arzt"}, "mama").success   # Name, Groß-/Kleinschreibung egal
    assert len(rows()) == 2


def test_no_calendar_at_all(client, admin_headers) -> None:
    client.post(f"{PREFIX}/persons", headers=admin_headers,
                json={"name": "Mama", "color": "#336699", "user_id": USERS["mama"][0]})
    r = run(BASE, "mama")
    assert not r.success and "noch keiner angelegt" in r.error


def test_all_day_and_explicit_end(client, admin_headers, fam) -> None:
    assert run({"titel": "Urlaub", "start": "2026-12-24", "ende": "2026-12-26", "ganztaegig": True}, "mama").success
    assert run({"titel": "Feiertag", "start": "2026-12-25", "ganztaegig": True}, "mama").success
    assert run({"titel": "Lang", "start": "2026-12-01T09:00", "ende": "2026-12-01 12:30"}, "mama").success
    a, b, c = rows()
    assert (a["all_day"], a["start_date"], a["end_date"]) == (1, "2026-12-24", "2026-12-26")
    assert (b["start_date"], b["end_date"]) == ("2026-12-25", "2026-12-25")
    assert (c["start_utc"], c["end_utc"]) == ("2026-12-01T08:00:00Z", "2026-12-01T11:30:00Z")


def test_summer_time_uses_family_zone(client, admin_headers, fam) -> None:
    assert run({"titel": "Sommer", "start": "2027-07-01 23:00"}, "mama").success
    assert rows()[0]["start_utc"] == "2027-07-01T21:00:00Z"                     # CEST = UTC+2, 23 Uhr bleibt 23 Uhr


@pytest.mark.parametrize("args", [
    {"start": "2026-12-01 10:00"}, {"titel": "  ", "start": "2026-12-01 10:00"}, {"titel": "X"},
    {"titel": "X", "start": "morgen"}, {"titel": "X", "start": "2026-12-01"}, {"titel": "X", "start": "2026-13-01 10:00"},
    {"titel": "X", "start": "2026-12-01 10:00", "ende": "bald"},
    {"titel": "X", "start": "2026-12-01 10:00", "ende": "2026-12-01 09:00"},
    {"titel": "X" * 300, "start": "2026-12-01 10:00"},
])
def test_bad_input_creates_nothing(client, admin_headers, fam, args) -> None:
    r = run(args, "mama")
    assert not r.success and r.error
    assert rows() == []


def test_tool_cannot_write_into_other_visibility_world(client, admin_headers, mama_headers, fam) -> None:
    """Gegenprobe zur Standard-Sichtbarkeit: Ein Termin 'für alle' wäre für Opa sichtbar, der Standard nicht."""
    run({**BASE, "titel": "Standard"}, "mama")
    run({**BASE, "titel": "Alle", "sichtbarkeit": "alle"}, "mama")
    from conftest import headers

    got = [e["title"] for e in client.get(f"{PREFIX}/events", headers=headers("opa"),
           params={"von": "2026-12-01", "bis": "2026-12-02"}).json()["events"]]
    assert got == ["Alle"]


def test_gegenprobe_default_visibility_all_would_leak(client, admin_headers, fam, monkeypatch) -> None:
    """Würde der Standard 'all' sein, sähe Opa den Arzttermin – der Test oben (Standard = participants) schützt davor."""
    from backend import tools_write
    from conftest import headers

    orig = tools_write.EventIn

    def leaky(**kw):
        kw["visibility"] = "all" if kw["visibility"] == "participants" else kw["visibility"]
        return orig(**kw)

    monkeypatch.setattr(tools_write, "EventIn", leaky)
    run({**BASE, "titel": "Standard", "personen": ["Oma"]}, "mama")
    got = [e["title"] for e in client.get(f"{PREFIX}/events", headers=headers("opa"),
           params={"von": "2026-12-01", "bis": "2026-12-02"}).json()["events"]]
    assert got == ["Standard"]
