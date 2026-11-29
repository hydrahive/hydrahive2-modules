"""Fremde .ics-Dateien sicher einlesen – gemeinsamer Parser für Datei-Import und Abo-Abholung.

Die elf Regeln aus dem Zieldokument („Fremde .ics-Dateien sicher einlesen“) sind hier und in `abo.py` umgesetzt; die
Stelle jeder Regel steht als `Regel N` im Kommentar. Der Parser ist rein (kein DB-Zugriff, kein Netz) und läuft
synchron – Aufrufer starten ihn mit `asyncio.to_thread` unter `wait_for` (Regel 2).

Ausgabe sind `ParsedEvent`-Zeilen in unserem Datenmodell (UTC-Text, ganztägig als Datum, RRULE nur in unserer
Untermenge). Alles, was nicht dazu passt, wird nicht abgelehnt, sondern entschärft und als Warnung gemeldet:
unbekannte Zeitzone → Zeitzone der Familie, nicht unterstützte Wiederholung → Einzeltermin.
"""
from __future__ import annotations

import hashlib
import re
import time
from dataclasses import dataclass, field
from datetime import date, datetime, time as dtime, timedelta, timezone
from zoneinfo import ZoneInfo

from icalendar import Calendar

from . import recurrence as rec
from .timeutil import known_zone

MAX_BYTES = 5 * 1024 * 1024        # Regel 1: Größe vor dem Parsen
MAX_EVENTS = 10_000                # Regel 5: Termine je Quelle
MAX_EXDATES = 5_000                # Regel 6: EXDATE je Termin
MAX_NESTING = 5                    # Regel 3: VCALENDAR > VEVENT > VALARM ist 3; mehr ist verdächtig
PARSE_SECONDS = 20.0               # Regel 2: Obergrenze fürs Parsen (auch als Frist in der Schleife)
MAX_LISTED = 50
TITLE_MAX, LOCATION_MAX, NOTE_MAX, UID_MAX = 200, 300, 5000, 255   # Regel 7: Feldlängen
_YEAR_MIN, _YEAR_MAX = 1900, 2200
_UTC_FMT = "%Y-%m-%dT%H:%M:%SZ"
_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_BLOCK = re.compile(r"^(BEGIN|END):([A-Za-z0-9-]*)", re.MULTILINE | re.IGNORECASE)


def one_line_breaks(text: str) -> str:
    """CRLF und einzelnes CR → LF. Das LF maskiert icalendar beim Schreiben als `\\n`, ein CR nicht."""
    return text.replace("\r\n", "\n").replace("\r", "\n")


class IcsError(Exception):
    """Die ganze Quelle ist unbrauchbar; `code` ist ein fester Fehlercode."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class _Skip(Exception):
    """Ein einzelnes VEVENT ist unbrauchbar (Grund als kurzer Code)."""


@dataclass
class ParsedEvent:
    uid: str
    title: str
    all_day: bool
    start_date: str | None
    end_date: str | None
    start_utc: str | None
    end_utc: str | None
    tzid: str
    location: str = ""
    note: str = ""
    rrule: str | None = None
    exdates: list = field(default_factory=list)   # date | aware datetime (UTC), nur bei Serien
    rid: date | datetime | None = None            # RECURRENCE-ID: Ausnahme von einer Serie
    cancelled: bool = False                       # Ausnahme mit STATUS:CANCELLED


@dataclass
class ParseResult:
    events: list[ParsedEvent] = field(default_factory=list)
    uids: set[str] = field(default_factory=set)   # alle gelesenen UIDs, auch von kaputten/übersprungenen Terminen
    errors: list[str] = field(default_factory=list)
    error_count: int = 0
    warnings: list[str] = field(default_factory=list)
    skipped: int = 0                               # absichtlich nicht übernommen (z. B. abgesagter Einzeltermin)

    def add_error(self, text: str) -> None:
        self.error_count += 1
        if len(self.errors) < MAX_LISTED:
            self.errors.append(text)

    def warn(self, text: str) -> None:
        if text not in self.warnings and len(self.warnings) < MAX_LISTED:
            self.warnings.append(text)


def check_size(size: int) -> None:
    if size > MAX_BYTES:
        raise IcsError("ics_too_large")


def _prepare(data: bytes) -> str:
    """Regel 1 und 3: Größe, Kopfzeile, Verschachtelungstiefe und Anzahl – alles bevor `icalendar` etwas sieht."""
    check_size(len(data))
    text = data.decode("utf-8-sig", errors="replace")
    if not text.lstrip().upper().startswith("BEGIN:VCALENDAR"):
        raise IcsError("ics_invalid")
    depth = events = 0
    for m in _BLOCK.finditer(text):
        if m.group(1).upper() == "BEGIN":
            depth += 1
            if depth > MAX_NESTING:
                raise IcsError("ics_nesting")
            if m.group(2).upper() == "VEVENT":
                events += 1
                if events > MAX_EVENTS:
                    raise IcsError("ics_too_many_events")
        else:
            depth -= 1
    return text


def _clean(value, limit: int, result: ParseResult) -> str:
    """Regel 7: nur Text, Steuerzeichen raus, gekürzt. HTML bleibt Text (die Oberfläche rendert es nie als HTML)."""
    # Einzelnes CR übersteht das ICS-Escaping und wäre im Export ein Zeilenende (Security-Review 5720e333).
    text = _CTRL.sub("", one_line_breaks(str(value))) if value is not None else ""
    text = text.strip()
    if len(text) > limit:
        result.warn("fields_truncated")
        text = text[:limit].rstrip()
    return text


@dataclass
class _Ctx:
    family_tz: str
    cal_tz: str
    result: ParseResult
    deadline: float

    def zone(self, tzid: str | None) -> str:
        """Regel 8: TZID nur gegen die bekannten IANA-Zonen auflösen, sonst Zeitzone der Familie + Warnung."""
        if not tzid:
            return self.cal_tz
        if known_zone(tzid):
            return tzid
        self.result.warn("tz_unknown")
        return self.family_tz


def _moment(value, params, ctx: _Ctx) -> tuple[datetime, str | None]:
    """Wert eines DTSTART/DTEND/EXDATE/RECURRENCE-ID → (aware UTC, Zone der Wandzeit oder None bei UTC-Angabe)."""
    tzid = params.get("TZID") if params is not None else None
    if tzid:                                        # Wandzeit in benannter Zone; Zone des Wertes selbst wird ignoriert
        name = ctx.zone(str(tzid)[:100])
        wall = value.replace(tzinfo=None)
        return wall.replace(tzinfo=ZoneInfo(name)).astimezone(timezone.utc), name
    if value.tzinfo is None:                        # schwebend: Googles X-WR-TIMEZONE, sonst Zone der Familie
        name = ctx.cal_tz
        return value.replace(tzinfo=ZoneInfo(name)).astimezone(timezone.utc), name
    return value.astimezone(timezone.utc), None     # Z oder fester Versatz: ein echter Zeitpunkt


def _check_year(value: date | datetime) -> None:
    if not _YEAR_MIN <= value.year <= _YEAR_MAX:
        raise _Skip("datum_ausser_bereich")


def _either(prop, params, ctx: _Ctx):
    """date bleibt date; datetime → (aware UTC, Zone)."""
    dt = getattr(prop, "dt", None)
    if isinstance(dt, datetime):
        moment, zone = _moment(dt, params, ctx)
        _check_year(moment)
        return moment, zone
    if isinstance(dt, date):
        _check_year(dt)
        return dt, None
    raise _Skip("datum_ungueltig")


def _duration_days(td: timedelta) -> int:
    return max(-(-int(td.total_seconds()) // 86400), 1)


def _rule(sub, ctx: _Ctx, uid: str) -> str | None:
    """Regel 6: nur unsere RRULE-Untermenge; alles andere wird ein Einzeltermin mit Warnung."""
    raw = sub.get("RRULE")
    if raw is None:
        return None
    if isinstance(raw, list):                       # mehrere RRULE: nicht eindeutig
        ctx.result.warn("rrule_unsupported")
        return None
    try:
        text = raw.to_ical().decode("utf-8", "replace")
    except Exception:
        ctx.result.warn("rrule_unsupported")
        return None
    m = re.search(r"COUNT=(\d+)", text)
    if m and int(m.group(1)) > 1000:                # Regel 6: COUNT kappen
        text = text.replace(m.group(0), "COUNT=1000")
        ctx.result.warn("rrule_count_capped")
    text = re.sub(r"UNTIL=(\d{8}T\d{6})(?![\dZ])", r"UNTIL=\1Z", text)   # schwebendes UNTIL als UTC lesen
    try:
        return rec.parse_rule(text).canonical()     # lehnt FREQ unter DAILY, INTERVAL=0, BYDAY mit Zahl usw. ab
    except rec.RuleError:
        ctx.result.warn("rrule_unsupported")
        return None


def _exdates(sub, ctx: _Ctx) -> list:
    raw = sub.get("EXDATE")
    if raw is None:
        return []
    lists = raw if isinstance(raw, list) else [raw]
    out: list = []
    for item in lists:
        params = getattr(item, "params", None)
        for entry in getattr(item, "dts", []):
            if len(out) >= MAX_EXDATES:
                raise _Skip("exdate_zu_viele")
            out.append(_either(entry, params, ctx)[0])
    return out


def _times(sub, ctx: _Ctx, rrule: str | None) -> dict:
    prop = sub.get("DTSTART")
    if prop is None:
        raise _Skip("dtstart_fehlt")
    start, zone = _either(prop, getattr(prop, "params", None), ctx)
    end_prop, dur_prop = sub.get("DTEND"), sub.get("DURATION")
    if not isinstance(start, datetime):             # ganztägig: Ende einschließlich
        last = start
        if end_prop is not None:
            end, _ = _either(end_prop, getattr(end_prop, "params", None), ctx)
            if isinstance(end, datetime):
                wall = end.astimezone(ZoneInfo(ctx.cal_tz))
                last = wall.date() if wall.time() != dtime.min else wall.date() - timedelta(days=1)
            else:
                last = end - timedelta(days=1)       # ICS-DTEND ist ausschließlich
        elif dur_prop is not None and isinstance(getattr(dur_prop, "dt", None), timedelta):
            last = start + timedelta(days=_duration_days(dur_prop.dt) - 1)
        last = max(last, start)
        _check_year(last)
        return {"all_day": True, "start_date": start.isoformat(), "end_date": last.isoformat(),
                "start_utc": None, "end_utc": None, "tzid": ctx.cal_tz}
    end = start
    if end_prop is not None:
        value, _ = _either(end_prop, getattr(end_prop, "params", None), ctx)
        if isinstance(value, datetime):
            end = value
    elif dur_prop is not None and isinstance(getattr(dur_prop, "dt", None), timedelta):
        end = start + dur_prop.dt
    if end < start:
        ctx.result.warn("end_before_start")
        end = start
    _check_year(end)
    if zone is None:                                 # echter UTC-Zeitpunkt
        # Eine UTC-Serie bliebe in Wandzeit der Familie nicht stabil über die Sommerzeit: in UTC belassen.
        zone = "UTC" if rrule else ctx.cal_tz
        if rrule:
            ctx.result.warn("utc_series")
    return {"all_day": False, "start_date": None, "end_date": None, "start_utc": start.strftime(_UTC_FMT),
            "end_utc": end.strftime(_UTC_FMT), "tzid": zone}


def _uid(sub, result: ParseResult) -> str:
    raw = sub.get("UID")
    text = _CTRL.sub("", str(raw)).replace("\r", "").replace("\n", "").strip() if raw is not None else ""
    if not text:
        raise _Skip("uid_fehlt")
    if len(text) > UID_MAX:                          # Kürzen würde kollidieren: stabiler Hash statt Abschneiden
        text = "h:" + hashlib.sha256(text.encode("utf-8", "replace")).hexdigest()
    return text


def _event(sub, ctx: _Ctx) -> ParsedEvent | None:
    result = ctx.result
    uid = _uid(sub, result)
    status = str(sub.get("STATUS", "")).upper()
    rid_prop = sub.get("RECURRENCE-ID")
    rid = None
    if rid_prop is not None:
        rid = _either(rid_prop, getattr(rid_prop, "params", None), ctx)[0]
    if status == "CANCELLED" and rid is None:        # abgesagter Einzeltermin: nichts anzeigen (UID bleibt unbekannt)
        result.skipped += 1
        return None
    result.uids.add(uid)                             # gelesene UIDs: Abos löschen nur, was nicht mehr vorkommt
    rrule = None if rid is not None else _rule(sub, ctx, uid)
    if sub.get("RDATE") is not None:
        result.warn("rdate_ignored")
    times = _times(sub, ctx, rrule)
    title = _clean(sub.get("SUMMARY"), TITLE_MAX, result) or "(ohne Titel)"
    return ParsedEvent(
        uid=uid, title=title, location=_clean(sub.get("LOCATION"), LOCATION_MAX, result),
        note=_clean(sub.get("DESCRIPTION"), NOTE_MAX, result), rrule=rrule,
        exdates=_exdates(sub, ctx) if rrule else [], rid=rid, cancelled=status == "CANCELLED", **times,
    )


def parse_ics(data: bytes, family_tz: str) -> ParseResult:
    """Liest eine .ics-Quelle. Wirft `IcsError` nur, wenn die ganze Quelle unbrauchbar ist (Größe, Kopf, Tiefe,
    Anzahl, kein Kalender); einzelne kaputte Termine landen in `errors` (Regel 9)."""
    deadline = time.monotonic() + PARSE_SECONDS
    text = _prepare(data)
    try:
        cal = Calendar.from_ical(text)
    except Exception:
        raise IcsError("ics_invalid") from None
    if getattr(cal, "name", None) != "VCALENDAR":
        raise IcsError("ics_invalid")
    result = ParseResult()
    x_wr = str(cal.get("X-WR-TIMEZONE", "") or "")[:100].strip()
    if x_wr and not known_zone(x_wr):
        result.warn("tz_unknown")
    ctx = _Ctx(family_tz=family_tz, cal_tz=x_wr if known_zone(x_wr) else family_tz, result=result, deadline=deadline)
    number = 0
    for sub in cal.subcomponents:                    # Regel 3: nur direkte Kinder; Tieferes sehen wir nie
        if sub.name != "VEVENT":                     # Regel 4: nur Namensvergleich, nie ==/in auf Komponenten
            continue                                 # Regel 8: VTIMEZONE & Co. werden nicht übernommen
        number += 1
        if time.monotonic() > deadline:
            raise IcsError("parse_timeout")
        try:
            parsed = _event(sub, ctx)
        except _Skip as e:                           # Regel 9: jedes VEVENT einzeln
            result.add_error(f"Termin {number}: {e}")
            try:
                result.uids.add(_uid(sub, result))
            except Exception:
                pass
            continue
        except Exception:
            result.add_error(f"Termin {number}: ungueltig")
            try:
                result.uids.add(_uid(sub, result))   # kaputt heißt nicht verschwunden: alten Stand behalten
            except Exception:
                pass
            continue
        if parsed is not None:
            result.events.append(parsed)
    return result
