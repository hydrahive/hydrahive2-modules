"""ICS-Import (Datei): Upsert, Rechte, Grenzen."""
from __future__ import annotations

import pytest
from conftest import PREFIX, USERS


@pytest.fixture
def fam(client, admin_headers):
    for name, user in (("Papa", USERS["admin"][0]), ("Mama", USERS["mama"][0])):
        client.post(f"{PREFIX}/persons", headers=admin_headers, json={"name": name, "color": "#336699", "user_id": user})
    return client.post(f"{PREFIX}/calendars", headers=admin_headers, json={"name": "Import"}).json()["id"]


def cal(*events: str) -> bytes:
    body = "".join(f"BEGIN:VEVENT\r\n{e}END:VEVENT\r\n" for e in events)
    return f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//\r\n{body}END:VCALENDAR\r\n".encode()


def upload(client, who, cid, data: bytes):
    return client.post(f"{PREFIX}/calendars/{cid}/import", headers=who, files={"file": ("x.ics", data, "text/calendar")})


def rows(cid):
    from hydrahive.db.connection import db

    with db() as conn:
        return conn.execute("SELECT * FROM module_familie_events WHERE calendar_id = ? ORDER BY id", (cid,)).fetchall()


A = "UID:a1\r\nDTSTART;TZID=Europe/Berlin:20261201T100000\r\nDTEND;TZID=Europe/Berlin:20261201T110000\r\nSUMMARY:Eins\r\n"


def test_import_creates_with_safe_defaults(client, mama_headers, fam) -> None:
    r = upload(client, mama_headers, fam, cal(A))
    assert r.status_code == 200, r.text
    assert r.json() == {"neu": 1, "aktualisiert": 0, "uebersprungen": 0, "fehler": [], "fehler_anzahl": 0, "warnungen": []}
    (row,) = rows(fam)
    assert (row["created_by_user_id"], row["visibility"], row["uid"]) == (USERS["mama"][0], "participants", "a1")
    from hydrahive.db.connection import db

    with db() as conn:
        assert conn.execute("SELECT COUNT(*) FROM module_familie_event_persons WHERE event_id = ?", (row["id"],)).fetchone()[0] == 0


def test_second_import_updates_not_duplicates(client, mama_headers, fam) -> None:
    upload(client, mama_headers, fam, cal(A))
    r = upload(client, mama_headers, fam, cal(A.replace("Eins", "Eins neu")))
    assert r.json()["neu"] == 0 and r.json()["aktualisiert"] == 1
    (row,) = rows(fam)
    assert row["title"] == "Eins neu"


def test_broken_event_reported_rest_imported(client, mama_headers, fam) -> None:
    r = upload(client, mama_headers, fam, cal(A, "UID:k\r\nDTSTART:2026XX\r\nSUMMARY:k\r\n"))
    j = r.json()
    assert j["neu"] == 1 and j["uebersprungen"] == 1 and j["fehler_anzahl"] == 1 and len(j["fehler"]) == 1


def test_unknown_tz_warning_in_answer(client, mama_headers, fam) -> None:
    r = upload(client, mama_headers, fam, cal("UID:z\r\nDTSTART;TZID=Fantasy/X:20261201T100000\r\nSUMMARY:z\r\n"))
    assert r.json()["warnungen"] == ["tz_unknown"]


def test_foreign_event_never_overwritten(client, admin_headers, mama_headers, fam) -> None:
    upload(client, mama_headers, fam, cal(A))
    r = upload(client, admin_headers, fam, cal(A.replace("Eins", "Übernommen")))
    assert r.json()["aktualisiert"] == 0 and r.json()["neu"] == 0
    assert rows(fam)[0]["title"] == "Eins"


def test_foreign_uid_is_not_revealed(client, admin_headers, mama_headers, fam) -> None:
    # Security-Review 5720e333: Ob eine UID einem fremden (auch privaten) Termin gehört, darf die Antwort nicht verraten.
    upload(client, mama_headers, fam, cal(A))
    ex = "UID:a1\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261208T100000\r\nDTSTART;TZID=Europe/Berlin:20261208T120000\r\n" \
         "DTEND;TZID=Europe/Berlin:20261208T130000\r\nSUMMARY:X\r\n"
    taken = upload(client, admin_headers, fam, cal(A, ex)).json()
    unknown = upload(client, admin_headers, fam, cal(A.replace("a1", "zz9"), ex.replace("a1", "zz8"))).json()
    assert taken["uebersprungen"] == 0 and taken["warnungen"] == []
    assert unknown["neu"] == 1 and unknown["uebersprungen"] == 1        # unbekannte UID: neu; Ausnahme ohne Serie


def test_too_large_413_and_not_calendar_400(client, mama_headers, fam) -> None:
    r = upload(client, mama_headers, fam, b"BEGIN:VCALENDAR\r\n" + b"X" * (6 * 1024 * 1024))
    assert r.status_code == 413 and r.json()["detail"]["code"] == "ics_too_large"
    r = upload(client, mama_headers, fam, b"hallo")
    assert r.status_code == 400 and r.json()["detail"]["code"] == "ics_invalid"
    assert rows(fam) == []


def test_oversized_body_rejected_before_reading(client, mama_headers, fam) -> None:
    # Security-Review 5720e333: Content-Length entscheidet, bevor der Multipart-Body gepuffert wird.
    big = {**mama_headers, "content-length": str(50 * 1024 * 1024), "content-type": "multipart/form-data; boundary=x"}
    r = client.post(f"{PREFIX}/calendars/{fam}/import", headers=big, content=b"--x--\r\n")
    assert r.status_code == 413 and r.json()["detail"]["code"] == "ics_too_large"
    r = client.post(f"{PREFIX}/calendars/{fam}/import", headers=mama_headers, files={"other": ("x.ics", b"BEGIN", "text/calendar")})
    assert r.status_code == 400 and r.json()["detail"]["code"] == "file_missing"


def test_rights(client, fremd_headers, mama_headers, fam) -> None:
    assert upload(client, fremd_headers, fam, cal(A)).status_code == 403              # nicht verknüpft
    assert upload(client, mama_headers, 99999, cal(A)).status_code == 404
    from hydrahive.db.connection import db

    with db() as conn:
        sub = conn.execute("INSERT INTO module_familie_calendars(name,color,kind,url) VALUES('Abo','#112233',"
                           "'subscription','https://example.com/a.ics')").lastrowid
    r = upload(client, mama_headers, sub, cal(A))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "subscription_read_only"  # nur lokale Kalender
    r = client.post(f"{PREFIX}/calendars/{fam}/import", headers=mama_headers)                 # ohne Datei
    assert r.status_code in (400, 411)


def test_exception_and_exdate_imported(client, mama_headers, fam) -> None:
    s = ("UID:s\r\nDTSTART;TZID=Europe/Berlin:20261201T100000\r\nDTEND;TZID=Europe/Berlin:20261201T110000\r\n"
         "SUMMARY:Chor\r\nRRULE:FREQ=DAILY;COUNT=5\r\nEXDATE;TZID=Europe/Berlin:20261203T100000\r\n")
    x = ("UID:s\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261202T100000\r\nDTSTART;TZID=Europe/Berlin:20261202T150000\r\n"
         "DTEND;TZID=Europe/Berlin:20261202T160000\r\nSUMMARY:Chor später\r\n")
    r = upload(client, mama_headers, fam, cal(s, x))
    assert r.json()["neu"] == 2
    r = client.get(f"{PREFIX}/events", headers=mama_headers, params={"von": "2026-12-01", "bis": "2026-12-06"})
    got = [(e["start_local"], e["title"]) for e in r.json()["events"]]
    assert got == [("2026-12-01T10:00", "Chor"), ("2026-12-02T15:00", "Chor später"),
                   ("2026-12-04T10:00", "Chor"), ("2026-12-05T10:00", "Chor")]
