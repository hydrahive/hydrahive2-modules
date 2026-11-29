"""Wiederholungen: Regel-Untermenge und Auflösung ohne Datenbank."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest
from backend import recurrence as rec

BERLIN = ZoneInfo("Europe/Berlin")
HOUR = timedelta(hours=1)


def _occ(rule: str, start: str, w0: str, w1: str, *, tz=BERLIN, dur=HOUR, limit=rec.MAX_OCCURRENCES):
    found, cut = rec.occurrences(rec.parse_rule(rule), datetime.fromisoformat(start), dur,
                                 datetime.fromisoformat(w0), datetime.fromisoformat(w1), tz=tz, limit=limit)
    return [o.isoformat(timespec="minutes") for o in found], cut


def test_weekly_byday() -> None:
    got, _ = _occ("FREQ=WEEKLY;BYDAY=MO,WE", "2026-12-07T10:00", "2026-12-07", "2026-12-22")
    assert got == ["2026-12-07T10:00", "2026-12-09T10:00", "2026-12-14T10:00", "2026-12-16T10:00", "2026-12-21T10:00"]


def test_weekly_interval_two() -> None:
    got, _ = _occ("FREQ=WEEKLY;INTERVAL=2", "2026-12-07T10:00", "2026-12-01", "2027-01-20")
    assert got == ["2026-12-07T10:00", "2026-12-21T10:00", "2027-01-04T10:00", "2027-01-18T10:00"]


def test_monthly_on_31st_clamps_to_month_end() -> None:
    got, _ = _occ("FREQ=MONTHLY", "2027-01-31T09:00", "2027-01-01", "2027-06-01")
    assert got == ["2027-01-31T09:00", "2027-02-28T09:00", "2027-03-31T09:00", "2027-04-30T09:00", "2027-05-31T09:00"]


def test_monthly_31st_leap_year_and_no_drift() -> None:
    got, _ = _occ("FREQ=MONTHLY", "2028-01-31T09:00", "2028-01-01", "2028-04-02")
    assert got == ["2028-01-31T09:00", "2028-02-29T09:00", "2028-03-31T09:00"]   # März wieder der 31., nicht der 29.


def test_monthly_last_day_minus_one() -> None:
    got, _ = _occ("FREQ=MONTHLY;BYMONTHDAY=-1", "2027-01-31T09:00", "2027-01-01", "2027-05-01")
    assert got == ["2027-01-31T09:00", "2027-02-28T09:00", "2027-03-31T09:00", "2027-04-30T09:00"]


def test_yearly_feb_29_clamps() -> None:
    got, _ = _occ("FREQ=YEARLY", "2028-02-29T09:00", "2028-01-01", "2031-01-01")
    assert got == ["2028-02-29T09:00", "2029-02-28T09:00", "2030-02-28T09:00"]


def test_daily_keeps_10_oclock_over_spring_dst() -> None:
    """Sommerzeit beginnt am 28.03.2027: 10:00 Berliner Zeit bleibt, die UTC-Zeit wandert von 09:00 auf 08:00."""
    got, _ = _occ("FREQ=DAILY", "2027-03-26T10:00", "2027-03-26", "2027-03-31")
    assert got == [f"2027-03-{d}T10:00" for d in (26, 27, 28, 29, 30)]
    utc = [datetime.fromisoformat(o).replace(tzinfo=BERLIN).astimezone(timezone.utc).strftime("%H:%M") for o in got]
    assert utc == ["09:00", "09:00", "08:00", "08:00", "08:00"]


def test_daily_keeps_10_oclock_over_autumn_dst() -> None:
    """Winterzeit beginnt am 31.10.2027: UTC wandert von 08:00 auf 09:00."""
    got, _ = _occ("FREQ=DAILY", "2027-10-29T10:00", "2027-10-29", "2027-11-02")
    assert got == [f"2027-{m}T10:00" for m in ("10-29", "10-30", "10-31", "11-01")]
    utc = [datetime.fromisoformat(o).replace(tzinfo=BERLIN).astimezone(timezone.utc).strftime("%H:%M") for o in got]
    assert utc == ["08:00", "08:00", "09:00", "09:00"]


def test_count_and_until() -> None:
    got, _ = _occ("FREQ=DAILY;COUNT=3", "2026-12-01T10:00", "2026-12-01", "2027-01-01")
    assert len(got) == 3
    got, _ = _occ("FREQ=DAILY;UNTIL=20261203", "2026-12-01T10:00", "2026-12-01", "2027-01-01")
    assert got == ["2026-12-01T10:00", "2026-12-02T10:00", "2026-12-03T10:00"]


def test_until_utc_compares_in_utc() -> None:
    # 10:00 Berlin = 09:00 UTC im Winter. UNTIL 09:00 UTC schließt den Tag noch ein, 08:59:59 nicht.
    got, _ = _occ("FREQ=DAILY;UNTIL=20261203T090000Z", "2026-12-01T10:00", "2026-12-01", "2027-01-01")
    assert got[-1] == "2026-12-03T10:00"
    got, _ = _occ("FREQ=DAILY;UNTIL=20261203T085959Z", "2026-12-01T10:00", "2026-12-01", "2027-01-01")
    assert got[-1] == "2026-12-02T10:00"


def test_window_start_skips_ahead_and_overlap_counts() -> None:
    # Ein Termin von 23:00 bis 01:00 reicht in den nächsten Tag: Fenster ab 00:00 berührt ihn noch.
    got, _ = _occ("FREQ=DAILY", "2026-12-01T23:00", "2026-12-03T00:00", "2026-12-04T00:00", dur=timedelta(hours=2))
    assert got == ["2026-12-02T23:00", "2026-12-03T23:00"]


def test_limit_truncates() -> None:
    got, cut = _occ("FREQ=DAILY", "2026-12-01T10:00", "2026-12-01", "2030-01-01", limit=50)
    assert len(got) == 50 and cut is True
    got, cut = _occ("FREQ=DAILY;COUNT=10", "2026-12-01T10:00", "2026-12-01", "2030-01-01", limit=50)
    assert len(got) == 10 and cut is False


def test_allday_series_uses_dates() -> None:
    got, _ = _occ("FREQ=WEEKLY", "2026-12-07T00:00", "2026-12-01", "2026-12-25", tz=None, dur=timedelta(days=1))
    assert got == ["2026-12-07T00:00", "2026-12-14T00:00", "2026-12-21T00:00"]


@pytest.mark.parametrize("text, code", [
    ("FREQ=SECONDLY", "rrule_unsupported"),
    ("FREQ=HOURLY", "rrule_unsupported"),
    ("FREQ=WEEKLY;BYDAY=1MO", "rrule_unsupported"),            # „erster Montag“ gehört nicht zur Untermenge
    ("FREQ=MONTHLY;BYDAY=MO", "rrule_unsupported"),            # BYDAY nur bei WEEKLY
    ("FREQ=MONTHLY;BYMONTHDAY=15", "rrule_unsupported"),       # nur -1
    ("FREQ=WEEKLY;BYMONTHDAY=-1", "rrule_unsupported"),        # -1 nur bei MONTHLY
    ("FREQ=YEARLY;BYMONTH=3", "rrule_unsupported"),
    ("FREQ=DAILY;BYSETPOS=1", "rrule_unsupported"),
    ("FREQ=DAILY;WKST=MO", "rrule_unsupported"),
    ("FREQ=DAILY;EXDATE=20261201", "rrule_unsupported"),
    ("FREQ=DAILY;COUNT=3;UNTIL=20261201", "rrule_invalid"),    # nicht beides
    ("FREQ=DAILY;COUNT=0", "rrule_invalid"),
    ("FREQ=DAILY;COUNT=1001", "rrule_invalid"),
    ("FREQ=DAILY;INTERVAL=0", "rrule_invalid"),
    ("FREQ=DAILY;INTERVAL=100", "rrule_invalid"),
    ("FREQ=DAILY;UNTIL=morgen", "rrule_invalid"),
    ("FREQ=DAILY;UNTIL=20261301", "rrule_invalid"),
    ("INTERVAL=2", "rrule_invalid"),
    ("FREQ=DAILY;FREQ=WEEKLY", "rrule_invalid"),
    ("FREQ=WEEKLY;BYDAY=MO,MO", "rrule_unsupported"),
    ("", "rrule_invalid"),
    ("quatsch", "rrule_invalid"),
])
def test_rule_subset_rejects_everything_else(text: str, code: str) -> None:
    with pytest.raises(rec.RuleError) as err:
        rec.parse_rule(text)
    assert err.value.code == code


def test_rule_accepts_subset_and_canonicalizes() -> None:
    assert rec.parse_rule("rrule:freq=weekly;byday=we,mo;interval=2;count=5").canonical() == \
        "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=5"
    assert rec.parse_rule("FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20271231").canonical() == \
        "FREQ=MONTHLY;BYMONTHDAY=-1;UNTIL=20271231"


def test_is_occurrence() -> None:
    rule = rec.parse_rule("FREQ=WEEKLY;BYDAY=MO")
    start = datetime(2026, 12, 7, 10, 0)
    assert rec.is_occurrence(rule, start, "2026-12-14T10:00:00", False, tz=BERLIN)
    assert not rec.is_occurrence(rule, start, "2026-12-15T10:00:00", False, tz=BERLIN)
    assert not rec.is_occurrence(rule, start, "unsinn", False, tz=BERLIN)
