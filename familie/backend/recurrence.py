"""Wiederholungen von Terminen: Regel prüfen und zur Laufzeit in Vorkommen auflösen.

Erlaubt ist nur eine kleine Untermenge von RRULE, alles andere wird abgelehnt:

- `FREQ`: DAILY, WEEKLY, MONTHLY, YEARLY (Pflicht)
- `INTERVAL`: 1 bis 99
- `BYDAY`: nur bei WEEKLY, Wochentage `MO,TU,WE,TH,FR,SA,SU` ohne Zahl davor
- `BYMONTHDAY`: nur `-1` (letzter Tag) und nur bei MONTHLY
- `UNTIL` (Datum `YYYYMMDD` oder `YYYYMMDDTHHMMSSZ`) oder `COUNT` (1 bis 1000), nicht beides

Gerechnet wird in lokaler Wandzeit der Zeitzone des Termins: Ein Termin um 10:00 bleibt über die Sommerzeit-Umstellung
hinweg um 10:00 Berliner Zeit (die UTC-Zeit wandert). Monatlich und jährlich klemmt der Tag aufs Monatsende: Ein Termin
am 31. fällt in Monaten mit 30 Tagen auf den 30., im Februar auf den 28. bzw. 29. (dateutil würde diese Monate auslassen).
"""
from __future__ import annotations

import calendar
import re
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from typing import Iterator
from zoneinfo import ZoneInfo

from dateutil.rrule import DAILY, MONTHLY, WEEKLY, rrule

MAX_OCCURRENCES = 2000       # je Abfrage, gegen Explosion bei langen Zeiträumen
_MAX_ITERATIONS = 100_000    # Schutz vor endloser Suche bis zum Fenster (z. B. täglich seit 200 Jahren)

_FREQS = ("DAILY", "WEEKLY", "MONTHLY", "YEARLY")
_DAYS = {"MO": 0, "TU": 1, "WE": 2, "TH": 3, "FR": 4, "SA": 5, "SU": 6}
_DAY_NAMES = {v: k for k, v in _DAYS.items()}
_KEYS = {"FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "UNTIL", "COUNT"}


class RuleError(ValueError):
    """Wiederholungsregel nicht erlaubt oder kaputt; `code` ist ein fester Fehlercode."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


@dataclass(frozen=True)
class Rule:
    freq: str
    interval: int = 1
    byday: tuple[int, ...] = ()
    last_day: bool = False
    until_date: date | None = None
    until_utc: datetime | None = None
    count: int | None = None

    def canonical(self) -> str:
        parts = [f"FREQ={self.freq}"]
        if self.interval != 1:
            parts.append(f"INTERVAL={self.interval}")
        if self.byday:
            parts.append("BYDAY=" + ",".join(_DAY_NAMES[d] for d in self.byday))
        if self.last_day:
            parts.append("BYMONTHDAY=-1")
        if self.until_date:
            parts.append("UNTIL=" + self.until_date.strftime("%Y%m%d"))
        if self.until_utc:
            parts.append("UNTIL=" + self.until_utc.strftime("%Y%m%dT%H%M%SZ"))
        if self.count is not None:
            parts.append(f"COUNT={self.count}")
        return ";".join(parts)


def _int(value: str, low: int, high: int, code: str) -> int:
    if not re.fullmatch(r"\d{1,4}", value) or not low <= int(value) <= high:
        raise RuleError(code)
    return int(value)


def parse_rule(text: str) -> Rule:
    """Prüft `text` und gibt die Regel zurück; wirft `RuleError` bei allem, was nicht zur Untermenge gehört."""
    text = (text or "").strip()
    if text.upper().startswith("RRULE:"):
        text = text[6:]
    if not text:
        raise RuleError("rrule_invalid")
    items: dict[str, str] = {}
    for part in text.split(";"):
        key, sep, value = part.partition("=")
        key, value = key.strip().upper(), value.strip().upper()
        if not sep or not value:
            raise RuleError("rrule_invalid")
        if key not in _KEYS:
            raise RuleError("rrule_unsupported")
        if key in items:
            raise RuleError("rrule_invalid")
        items[key] = value
    freq = items.get("FREQ")
    if freq not in _FREQS:
        raise RuleError("rrule_unsupported" if freq else "rrule_invalid")
    interval = _int(items["INTERVAL"], 1, 99, "rrule_invalid") if "INTERVAL" in items else 1

    byday: tuple[int, ...] = ()
    if "BYDAY" in items:
        if freq != "WEEKLY":
            raise RuleError("rrule_unsupported")
        days = items["BYDAY"].split(",")
        if any(d not in _DAYS for d in days) or len(set(days)) != len(days):
            raise RuleError("rrule_unsupported")
        byday = tuple(sorted(_DAYS[d] for d in days))

    last_day = False
    if "BYMONTHDAY" in items:
        if freq != "MONTHLY" or items["BYMONTHDAY"] != "-1":
            raise RuleError("rrule_unsupported")
        last_day = True

    if "UNTIL" in items and "COUNT" in items:
        raise RuleError("rrule_invalid")
    until_date = until_utc = None
    if "UNTIL" in items:
        raw = items["UNTIL"]
        try:
            if re.fullmatch(r"\d{8}", raw):
                until_date = datetime.strptime(raw, "%Y%m%d").date()
            elif re.fullmatch(r"\d{8}T\d{6}Z", raw):
                until_utc = datetime.strptime(raw, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
            else:
                raise RuleError("rrule_invalid")
        except ValueError:
            raise RuleError("rrule_invalid") from None
    count = _int(items["COUNT"], 1, 1000, "rrule_invalid") if "COUNT" in items else None
    return Rule(freq, interval, byday, last_day, until_date, until_utc, count)


def _clamped(start: datetime, months: int) -> datetime:
    """`start` um `months` Monate verschoben, der Tag auf das Monatsende geklemmt."""
    index = start.year * 12 + (start.month - 1) + months
    year, month = divmod(index, 12)
    month += 1
    day = min(start.day, calendar.monthrange(year, month)[1])
    return datetime.combine(date(year, month, day), start.time())


def _candidates(rule: Rule, start: datetime) -> Iterator[datetime]:
    """Alle Vorkommen (lokale Wandzeit, naiv) ab `start`, aufsteigend, ohne UNTIL (das prüft der Aufrufer)."""
    if (rule.freq == "MONTHLY" and not rule.last_day) or rule.freq == "YEARLY":
        step = rule.interval * (12 if rule.freq == "YEARLY" else 1)
        n = 0
        while rule.count is None or n < rule.count:
            yield _clamped(start, n * step)
            n += 1
        return
    freq = {"DAILY": DAILY, "WEEKLY": WEEKLY, "MONTHLY": MONTHLY}[rule.freq]
    kwargs: dict = {"dtstart": start, "interval": rule.interval}
    if rule.count is not None:
        kwargs["count"] = rule.count
    if rule.byday:
        kwargs["byweekday"] = rule.byday
    if rule.last_day:
        kwargs["bymonthday"] = -1
    yield from rrule(freq, **kwargs)


def occurrences(
    rule: Rule, start: datetime, duration: timedelta, window_start: datetime, window_end: datetime,
    *, tz: ZoneInfo | None, limit: int = MAX_OCCURRENCES,
) -> tuple[list[datetime], bool]:
    """Vorkommen (Beginn in lokaler Wandzeit), die [window_start, window_end) berühren; beides naive Wandzeit.

    `tz` ist die Zeitzone des Termins; bei ganztägigen Terminen None (reine Tage, UNTIL zählt nach Datum).
    Rückgabe: (Vorkommen, abgeschnitten). Abgeschnitten heißt: es gab mehr als `limit`.
    """
    result: list[datetime] = []
    for i, occ in enumerate(_candidates(rule, start)):
        if i >= _MAX_ITERATIONS or occ >= window_end:
            break
        if rule.until_date and occ.date() > rule.until_date:
            break
        if rule.until_utc:
            moment = occ.replace(tzinfo=tz).astimezone(timezone.utc) if tz else occ.replace(tzinfo=timezone.utc)
            if moment > rule.until_utc:
                break
        end = occ + duration
        if end > window_start or (duration == timedelta(0) and occ >= window_start):
            if len(result) >= limit:
                return result, True
            result.append(occ)
    return result, False


def occurrence_key(occ: datetime, all_day: bool) -> str:
    """Kennung eines Vorkommens (`recurrence_id`): Tag bei ganztägig, sonst lokale Wandzeit auf die Sekunde."""
    return occ.date().isoformat() if all_day else occ.isoformat(timespec="seconds")


def is_occurrence(rule: Rule, start: datetime, key: str, all_day: bool, *, tz: ZoneInfo | None) -> bool:
    """Gehört `key` zu einem echten Vorkommen der Serie? Schützt davor, Ausnahmen für Tage ohne Termin anzulegen."""
    try:
        wanted = datetime.fromisoformat(key)
    except ValueError:
        return False
    if all_day:
        wanted = datetime.combine(wanted.date(), time.min)
    found, _ = occurrences(rule, start, timedelta(0), wanted, wanted + timedelta(seconds=1), tz=tz, limit=5)
    return any(occurrence_key(o, all_day) == key for o in found)
