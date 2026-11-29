"""Zeiten der Termine: Eingabe als Wandzeit in einer Zeitzone, gespeichert als UTC (ganztägig als reines Datum)."""
from __future__ import annotations

import sqlite3
from datetime import date, datetime, timezone
from functools import lru_cache
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

from fastapi import status
from hydrahive.api.middleware.errors import coded

DEFAULT_TZ = "Europe/Berlin"
_UTC_FMT = "%Y-%m-%dT%H:%M:%SZ"


@lru_cache(maxsize=1)
def _known_zones() -> frozenset[str]:
    return frozenset(available_timezones())


def known_zone(name: str | None) -> bool:
    """Ist `name` eine bekannte IANA-Zone? (Für fremde Quellen: erst fragen, dann auflösen.)"""
    return bool(name) and name in _known_zones()


def get_tz(name: str | None) -> ZoneInfo:
    """Nur bekannte IANA-Zonen (Security-Review 503d0981) – keine Pfade, keine Fantasie-Namen aus fremden Quellen."""
    name = name or DEFAULT_TZ
    if name not in _known_zones():
        raise coded(status.HTTP_400_BAD_REQUEST, "tzid_invalid")
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        raise coded(status.HTTP_400_BAD_REQUEST, "tzid_invalid") from None


def family_tzid(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT timezone FROM module_familie_settings WHERE id = 1").fetchone()
    return row["timezone"] if row else DEFAULT_TZ


def parse_day(text: str) -> date:
    try:
        return date.fromisoformat(text)
    except ValueError:
        raise coded(status.HTTP_400_BAD_REQUEST, "date_invalid") from None


def parse_local(text: str) -> datetime:
    try:
        value = datetime.fromisoformat(text)
    except ValueError:
        raise coded(status.HTTP_400_BAD_REQUEST, "date_invalid") from None
    return value.replace(tzinfo=None)


def to_utc_text(local: datetime, tz: ZoneInfo) -> str:
    return local.replace(tzinfo=tz).astimezone(timezone.utc).strftime(_UTC_FMT)


def utc_aware(text: str) -> datetime:
    return datetime.strptime(text, _UTC_FMT).replace(tzinfo=timezone.utc)


def to_wall(text: str, tz: ZoneInfo) -> datetime:
    """UTC-Text → Wandzeit (naiv) in `tz`."""
    return utc_aware(text).astimezone(tz).replace(tzinfo=None)


def resolve_times(
    all_day: bool, start_date: str | None, end_date: str | None,
    start_local: str | None, end_local: str | None, tzid: str,
) -> dict:
    """Spalten für Beginn und Ende. Ganztägig: Datum von/bis (letzter Tag einschließlich). Sonst: Wandzeit in `tzid`."""
    if all_day:
        get_tz(tzid)                                   # auch ganztägig nur bekannte Zonen speichern
        if start_local or end_local:
            raise coded(status.HTTP_400_BAD_REQUEST, "time_conflict")
        if not start_date or not end_date:
            raise coded(status.HTTP_400_BAD_REQUEST, "time_required")
        first, last = parse_day(start_date), parse_day(end_date)
        if last < first:
            raise coded(status.HTTP_400_BAD_REQUEST, "end_before_start")
        return {"all_day": 1, "start_date": first.isoformat(), "end_date": last.isoformat(),
                "start_utc": None, "end_utc": None, "tzid": tzid}
    if start_date or end_date:
        raise coded(status.HTTP_400_BAD_REQUEST, "time_conflict")
    if not start_local or not end_local:
        raise coded(status.HTTP_400_BAD_REQUEST, "time_required")
    tz = get_tz(tzid)
    first, last = parse_local(start_local), parse_local(end_local)
    start_utc, end_utc = to_utc_text(first, tz), to_utc_text(last, tz)
    if end_utc < start_utc:
        raise coded(status.HTTP_400_BAD_REQUEST, "end_before_start")
    return {"all_day": 0, "start_date": None, "end_date": None, "start_utc": start_utc, "end_utc": end_utc,
            "tzid": tzid}
