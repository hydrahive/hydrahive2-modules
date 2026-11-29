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
    assert r.json() == {"neu": 1, "aktualisiert": 0, "uebersprungen": 0, "fehler": [], "fehler_anzahl": 0, "warnungen": [],
                         "exceptions_dropped": 0}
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


# ── Kleinkram 2: Rechte vor dem Lesen der Datei ───────────────────────────────────────────────────────────────

def _spy(monkeypatch):
    from backend import ics_import

    calls: list[str] = []
    orig_read, orig_parse = ics_import.read_limited, ics_import.parse_async

    async def read(file):
        calls.append("read")
        return await orig_read(file)

    async def parse(data, tz):
        calls.append("parse")
        return await orig_parse(data, tz)

    monkeypatch.setattr(ics_import, "read_limited", read)
    monkeypatch.setattr(ics_import, "parse_async", parse)
    return calls


def test_unlinked_user_gets_403_without_reading_or_parsing(client, fremd_headers, fam, monkeypatch) -> None:
    calls = _spy(monkeypatch)
    r = upload(client, fremd_headers, fam, cal(A))
    assert r.status_code == 403 and r.json()["detail"]["code"] == "nicht_verknuepft"
    assert calls == [], "Datei darf vor der Rechteprüfung weder gelesen noch geparst werden"


def test_unknown_and_subscription_calendar_rejected_without_reading(client, mama_headers, fam, monkeypatch) -> None:
    from hydrahive.db.connection import db

    calls = _spy(monkeypatch)
    assert upload(client, mama_headers, 99999, cal(A)).status_code == 404
    with db() as conn:
        sub = conn.execute("INSERT INTO module_familie_calendars(name,color,kind,url) VALUES('Abo','#112233',"
                           "'subscription','https://example.com/a.ics')").lastrowid
    r = upload(client, mama_headers, sub, cal(A))
    assert r.status_code == 409 and r.json()["detail"]["code"] == "subscription_read_only"
    assert calls == []


def test_allowed_user_still_reads_and_parses(client, mama_headers, fam, monkeypatch) -> None:
    calls = _spy(monkeypatch)
    assert upload(client, mama_headers, fam, cal(A)).status_code == 200
    assert calls == ["read", "parse"]


def test_gegenprobe_without_precheck_the_file_is_read_first(client, fremd_headers, fam, monkeypatch) -> None:
    """Ohne die Vorab-Prüfung (Route und import_ics) würde der Server die Datei zuerst lesen – der Test oben schützt wirklich."""
    from backend import ics_import

    calls = _spy(monkeypatch)
    monkeypatch.setattr(ics_import, "precheck", lambda calendar_id, principal: "Europe/Berlin")
    upload(client, fremd_headers, fam, cal(A))
    assert calls[:1] == ["read"]                                    # erst gelesen, dann (zu spät) abgelehnt


# ── Kleinkram 3: Re-Import meldet verworfene Ausnahmen ────────────────────────────────────────────────────────

SERIES = ("UID:s\r\nDTSTART;TZID=Europe/Berlin:20261201T100000\r\nDTEND;TZID=Europe/Berlin:20261201T110000\r\n"
          "SUMMARY:Chor\r\nRRULE:FREQ=DAILY;COUNT=5\r\n")


def _series_id(cid):
    return next(r["id"] for r in rows(cid) if r["uid"] == "s" and r["recurrence_parent_id"] is None)


def test_reimport_reports_dropped_exceptions(client, mama_headers, fam) -> None:
    r = upload(client, mama_headers, fam, cal(SERIES))
    assert r.json()["exceptions_dropped"] == 0                                    # frisch: nichts zu verlieren
    sid = _series_id(fam)
    # in der Oberfläche: ein Vorkommen verschieben, ein anderes absagen
    assert client.put(f"{PREFIX}/events/{sid}/occurrences/2026-12-02T10:00:00", headers=mama_headers,
                      json={"start_local": "2026-12-02T15:00", "end_local": "2026-12-02T16:00"}).status_code == 200
    assert client.post(f"{PREFIX}/events/{sid}/occurrences/2026-12-03T10:00:00/cancel", headers=mama_headers).status_code == 200
    r = upload(client, mama_headers, fam, cal(SERIES))                            # Datei kennt beide Ausnahmen nicht
    j = r.json()
    assert j["aktualisiert"] == 1 and j["exceptions_dropped"] == 2
    got = [e["start_local"] for e in client.get(f"{PREFIX}/events", headers=mama_headers,
           params={"von": "2026-12-01", "bis": "2026-12-06"}).json()["events"]]
    assert "2026-12-02T15:00" not in got and "2026-12-03T10:00" in got            # tatsächlich zurückgesetzt


def test_reimport_of_unchanged_roundtrip_reports_zero(client, mama_headers, fam) -> None:
    ex = ("UID:s\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261202T100000\r\nDTSTART;TZID=Europe/Berlin:20261202T150000\r\n"
          "DTEND;TZID=Europe/Berlin:20261202T160000\r\nSUMMARY:Chor\r\n")
    data = cal(SERIES + "EXDATE;TZID=Europe/Berlin:20261204T100000\r\n", ex)
    assert upload(client, mama_headers, fam, data).json()["exceptions_dropped"] == 0
    j = upload(client, mama_headers, fam, data).json()                            # identisch noch einmal
    assert j["aktualisiert"] == 1 and j["exceptions_dropped"] == 0                # alles kommt aus der Datei wieder


def test_roundtrip_with_ui_cancellation_and_location_reports_zero(client, mama_headers, fam) -> None:
    # Review 1136527c: Absage in der Oberfläche (ohne Ort/Notiz) → Export → Re-Import (EXDATE mit Ort der Serie) = kein Verlust.
    with_loc = SERIES.replace("SUMMARY:Chor\r\n", "SUMMARY:Chor\r\nLOCATION:Kirche\r\nDESCRIPTION:Notiz\r\n")
    upload(client, mama_headers, fam, cal(with_loc))
    sid = _series_id(fam)
    assert client.post(f"{PREFIX}/events/{sid}/occurrences/2026-12-03T10:00:00/cancel", headers=mama_headers).status_code < 300
    data = client.get(f"{PREFIX}/export.ics", headers=mama_headers, params={"calendar_id": fam}).content
    j = upload(client, mama_headers, fam, data).json()
    assert j["aktualisiert"] == 1 and j["exceptions_dropped"] == 0


def test_reimport_counts_only_what_is_really_lost(client, mama_headers, fam) -> None:
    ex = ("UID:s\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261202T100000\r\nDTSTART;TZID=Europe/Berlin:20261202T150000\r\n"
          "DTEND;TZID=Europe/Berlin:20261202T160000\r\nSUMMARY:Chor\r\n")
    upload(client, mama_headers, fam, cal(SERIES, ex))
    sid = _series_id(fam)
    client.post(f"{PREFIX}/events/{sid}/occurrences/2026-12-03T10:00:00/cancel", headers=mama_headers)   # nur in der Oberfläche
    j = upload(client, mama_headers, fam, cal(SERIES, ex)).json()
    assert j["exceptions_dropped"] == 1                                           # die Absage, nicht die Datei-Ausnahme


def test_new_event_and_foreign_series_report_zero(client, admin_headers, mama_headers, fam) -> None:
    upload(client, mama_headers, fam, cal(SERIES))
    sid = _series_id(fam)
    client.post(f"{PREFIX}/events/{sid}/occurrences/2026-12-03T10:00:00/cancel", headers=mama_headers)
    j = upload(client, admin_headers, fam, cal(SERIES)).json()                    # fremde Serie: nie angefasst, nie gezählt
    assert j["aktualisiert"] == 0 and j["exceptions_dropped"] == 0
    assert len([r for r in rows(fam) if r["recurrence_parent_id"] == sid]) == 1


def test_gegenprobe_dropped_counter_off_reports_nothing(client, mama_headers, fam, monkeypatch) -> None:
    """Ohne die Zählung bliebe das Verwerfen unsichtbar – der erste Test oben schützt wirklich."""
    from backend import ics_import

    upload(client, mama_headers, fam, cal(SERIES))
    sid = _series_id(fam)
    client.post(f"{PREFIX}/events/{sid}/occurrences/2026-12-03T10:00:00/cancel", headers=mama_headers)
    monkeypatch.setattr(ics_import, "_exception_signatures", lambda conn, parent_id: set())
    assert upload(client, mama_headers, fam, cal(SERIES)).json()["exceptions_dropped"] == 0
