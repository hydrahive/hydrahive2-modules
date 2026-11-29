"""Parser für fremde .ics-Dateien (Regeln aus „Fremde .ics-Dateien sicher einlesen“)."""
from __future__ import annotations

import time

import pytest

from backend import ics_parse
from backend.ics_parse import IcsError, parse_ics

FAM = "Europe/Berlin"


def cal(*events: str, head: str = "") -> bytes:
    body = "".join(f"BEGIN:VEVENT\r\n{e}END:VEVENT\r\n" for e in events)
    return f"BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//\r\n{head}{body}END:VCALENDAR\r\n".encode()


def test_timed_event_converted_to_utc() -> None:
    r = parse_ics(cal("UID:a1\r\nDTSTART;TZID=Europe/Berlin:20261201T100000\r\n"
                      "DTEND;TZID=Europe/Berlin:20261201T113000\r\nSUMMARY:Zahnarzt\r\nLOCATION:Praxis\r\n"
                      "DESCRIPTION:Karte mitnehmen\r\n"), FAM)
    assert r.errors == [] and len(r.events) == 1
    e = r.events[0]
    assert (e.uid, e.title, e.location, e.note) == ("a1", "Zahnarzt", "Praxis", "Karte mitnehmen")
    assert (e.start_utc, e.end_utc, e.tzid, e.all_day) == ("2026-12-01T09:00:00Z", "2026-12-01T10:30:00Z", FAM, False)


def test_all_day_end_is_inclusive() -> None:
    r = parse_ics(cal("UID:g1\r\nDTSTART;VALUE=DATE:20261224\r\nDTEND;VALUE=DATE:20261227\r\nSUMMARY:Urlaub\r\n",
                      "UID:g2\r\nDTSTART;VALUE=DATE:20261231\r\nSUMMARY:Silvester\r\n"), FAM)
    a, b = r.events
    assert (a.all_day, a.start_date, a.end_date, a.start_utc) == (True, "2026-12-24", "2026-12-26", None)
    assert (b.start_date, b.end_date) == ("2026-12-31", "2026-12-31")


def test_rrule_and_exdate() -> None:
    r = parse_ics(cal("UID:s1\r\nDTSTART;TZID=Europe/Berlin:20261201T100000\r\nDTEND;TZID=Europe/Berlin:20261201T110000\r\n"
                      "SUMMARY:Chor\r\nRRULE:FREQ=WEEKLY;BYDAY=TU;COUNT=10\r\n"
                      "EXDATE;TZID=Europe/Berlin:20261208T100000,20261215T100000\r\n"), FAM)
    e = r.events[0]
    assert e.rrule == "FREQ=WEEKLY;BYDAY=TU;COUNT=10" and len(e.exdates) == 2
    assert e.exdates[0].isoformat() == "2026-12-08T09:00:00+00:00"
    assert r.warnings == []


def test_recurrence_id_exception() -> None:
    r = parse_ics(cal("UID:s1\r\nDTSTART;TZID=Europe/Berlin:20261201T100000\r\nSUMMARY:Chor\r\nRRULE:FREQ=DAILY\r\n",
                      "UID:s1\r\nRECURRENCE-ID;TZID=Europe/Berlin:20261202T100000\r\n"
                      "DTSTART;TZID=Europe/Berlin:20261202T150000\r\nSUMMARY:Chor später\r\n"), FAM)
    master, exc = r.events
    assert master.rid is None and exc.rid is not None and exc.rrule is None and exc.start_utc == "2026-12-02T14:00:00Z"


def test_unknown_tzid_falls_back_to_family_zone_with_warning() -> None:
    r = parse_ics(cal("UID:z1\r\nDTSTART;TZID=Fantasy/Land:20261201T100000\r\nDTEND;TZID=Fantasy/Land:20261201T110000\r\n"
                      "SUMMARY:X\r\n"), FAM)
    assert r.events[0].start_utc == "2026-12-01T09:00:00Z" and r.events[0].tzid == FAM
    assert "tz_unknown" in r.warnings


def test_traversal_tzid_is_not_resolved() -> None:
    r = parse_ics(cal("UID:z2\r\nDTSTART;TZID=../../etc/passwd:20261201T100000\r\nSUMMARY:X\r\n"), FAM)
    assert r.events[0].tzid == FAM and "tz_unknown" in r.warnings


def test_google_x_wr_timezone_with_floating_times() -> None:
    r = parse_ics(cal("UID:gg@google.com\r\nDTSTART:20270330T233000\r\nDTEND:20270331T003000\r\nSUMMARY:Spät\r\n",
                      head="X-WR-TIMEZONE:America/New_York\r\n"), FAM)
    e = r.events[0]
    assert e.tzid == "America/New_York" and e.start_utc == "2027-03-31T03:30:00Z"      # EDT = UTC-4


def test_utc_series_stays_utc_with_warning() -> None:
    r = parse_ics(cal("UID:u1\r\nDTSTART:20261201T100000Z\r\nDTEND:20261201T110000Z\r\nSUMMARY:U\r\nRRULE:FREQ=WEEKLY\r\n"), FAM)
    assert r.events[0].tzid == "UTC" and "utc_series" in r.warnings


def test_too_large_rejected_before_parsing() -> None:
    big = b"BEGIN:VCALENDAR\r\n" + b"X" * (6 * 1024 * 1024)
    t = time.monotonic()
    with pytest.raises(IcsError) as e:
        parse_ics(big, FAM)
    assert e.value.code == "ics_too_large" and time.monotonic() - t < 1


def test_exactly_limit_is_not_rejected_for_size() -> None:
    ics_parse.check_size(ics_parse.MAX_BYTES)             # Gegenprobe zur Grenze: genau 5 MB ist erlaubt
    with pytest.raises(IcsError):
        ics_parse.check_size(ics_parse.MAX_BYTES + 1)


@pytest.mark.parametrize("data", [b"", b"hallo welt", b"BEGIN:VEVENT\r\nEND:VEVENT\r\n", b"\xff\xfe\x00junk"])
def test_not_a_calendar(data: bytes) -> None:
    with pytest.raises(IcsError) as e:
        parse_ics(data, FAM)
    assert e.value.code == "ics_invalid"


def test_nesting_depth_26_rejected_fast() -> None:
    txt = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + "BEGIN:VEVENT\r\nUID:x\r\n" * 26 + "END:VEVENT\r\n" * 26 + "END:VCALENDAR\r\n"
    t = time.monotonic()
    with pytest.raises(IcsError) as e:
        parse_ics(txt.encode(), FAM)
    assert e.value.code == "ics_nesting" and time.monotonic() - t < 1


def test_normal_alarm_inside_event_is_fine() -> None:
    r = parse_ics(cal("UID:al\r\nDTSTART:20261201T100000Z\r\nSUMMARY:A\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\n"
                      "DESCRIPTION:x\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\n"), FAM)
    assert len(r.events) == 1 and r.errors == []


def test_too_many_events_rejected(monkeypatch) -> None:
    monkeypatch.setattr(ics_parse, "MAX_EVENTS", 3)
    one = "UID:{i}\r\nDTSTART:20261201T100000Z\r\nSUMMARY:A\r\n"
    with pytest.raises(IcsError) as e:
        parse_ics(cal(*[one.format(i=i) for i in range(4)]), FAM)
    assert e.value.code == "ics_too_many_events"
    assert len(parse_ics(cal(*[one.format(i=i) for i in range(3)]), FAM).events) == 3


@pytest.mark.parametrize("rule", ["FREQ=SECONDLY", "FREQ=HOURLY;INTERVAL=1", "FREQ=DAILY;INTERVAL=0",
                                  "FREQ=MONTHLY;BYDAY=1MO", "FREQ=WEEKLY;BYSETPOS=1"])
def test_unsupported_rrule_becomes_single_event_with_warning(rule: str) -> None:
    r = parse_ics(cal(f"UID:r1\r\nDTSTART:20261201T100000\r\nSUMMARY:R\r\nRRULE:{rule}\r\n"), FAM)
    assert len(r.events) == 1 and r.events[0].rrule is None
    assert "rrule_unsupported" in r.warnings


def test_count_capped() -> None:
    r = parse_ics(cal("UID:c1\r\nDTSTART:20261201T100000\r\nSUMMARY:C\r\nRRULE:FREQ=DAILY;COUNT=999999\r\n"), FAM)
    assert r.events[0].rrule == "FREQ=DAILY;COUNT=1000" and "rrule_count_capped" in r.warnings


def test_too_many_exdates_marks_event_as_error(monkeypatch) -> None:
    monkeypatch.setattr(ics_parse, "MAX_EXDATES", 2)
    r = parse_ics(cal("UID:e1\r\nDTSTART:20261201T100000\r\nSUMMARY:E\r\nRRULE:FREQ=DAILY\r\n"
                      "EXDATE:20261202T100000,20261203T100000,20261204T100000\r\n",
                      "UID:e2\r\nDTSTART:20261201T100000\r\nSUMMARY:ok\r\n"), FAM)
    assert [e.uid for e in r.events] == ["e2"] and r.error_count == 1 and "e1" in r.uids


def test_field_lengths_truncated() -> None:
    r = parse_ics(cal("UID:l1\r\nDTSTART:20261201T100000\r\nSUMMARY:" + "T" * 900 + "\r\nLOCATION:" + "O" * 900
                      + "\r\nDESCRIPTION:" + "N" * 9000 + "\r\n"), FAM)
    e = r.events[0]
    assert (len(e.title), len(e.location), len(e.note)) == (200, 300, 5000) and "fields_truncated" in r.warnings


def test_html_and_control_chars_stay_plain_text() -> None:
    r = parse_ics(cal("UID:h1\r\nDTSTART:20261201T100000\r\nSUMMARY:<b>fett</b>\x07\r\n"), FAM)
    assert r.events[0].title == "<b>fett</b>"          # bleibt Text, Steuerzeichen raus


def test_long_uid_hashed_not_cut() -> None:
    a = parse_ics(cal("UID:" + "u" * 400 + "a\r\nDTSTART:20261201T100000\r\nSUMMARY:A\r\n"), FAM).events[0].uid
    b = parse_ics(cal("UID:" + "u" * 400 + "b\r\nDTSTART:20261201T100000\r\nSUMMARY:A\r\n"), FAM).events[0].uid
    assert a != b and len(a) < 255


def test_broken_event_does_not_kill_the_rest() -> None:
    r = parse_ics(cal("UID:ok1\r\nDTSTART:20261201T100000Z\r\nSUMMARY:eins\r\n",
                      "UID:kaputt\r\nDTSTART:2026XX01\r\nSUMMARY:kaputt\r\n",
                      "SUMMARY:ohne uid\r\nDTSTART:20261201T100000Z\r\n",
                      "UID:ohnestart\r\nSUMMARY:x\r\n",
                      "UID:ok2\r\nDTSTART:20261202T100000Z\r\nSUMMARY:zwei\r\n"), FAM)
    assert [e.uid for e in r.events] == ["ok1", "ok2"]
    assert r.error_count == 3 and len(r.errors) == 3
    assert "kaputt" in r.uids                           # kaputt heißt nicht verschwunden


def test_cancelled_single_event_skipped_and_vtimezone_ignored() -> None:
    vtz = ("BEGIN:VTIMEZONE\r\nTZID:Europe/Berlin\r\nBEGIN:STANDARD\r\nDTSTART:19701025T030000\r\nTZOFFSETFROM:+0200\r\n"
           "TZOFFSETTO:+0100\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n")
    r = parse_ics(cal("UID:x1\r\nDTSTART:20261201T100000Z\r\nSUMMARY:abgesagt\r\nSTATUS:CANCELLED\r\n",
                      "UID:x2\r\nDTSTART:20261201T100000Z\r\nSUMMARY:da\r\n", head=vtz), FAM)
    assert [e.uid for e in r.events] == ["x2"] and r.skipped == 1


def test_dtend_before_dtstart_is_clamped() -> None:
    r = parse_ics(cal("UID:b1\r\nDTSTART:20261201T100000Z\r\nDTEND:20261201T090000Z\r\nSUMMARY:B\r\n"), FAM)
    assert r.events[0].end_utc == r.events[0].start_utc and "end_before_start" in r.warnings


def test_year_out_of_range_is_error() -> None:
    r = parse_ics(cal("UID:y1\r\nDTSTART:99990101T100000Z\r\nSUMMARY:B\r\n"), FAM)
    assert r.events == [] and r.error_count == 1
