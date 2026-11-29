"""Wand der Vitrine: Termine von heute und morgen, nur Sichtbarkeit „Alle“ (Zieldokument familie-kalender.md, Etappe 2a).

Eine kleine, feste Lesefunktion ohne Nutzer: Die Vitrine-Statuszentrale läuft ohne Anmeldung (Kiosk-Schlüssel, nur 127.0.0.1)
und liest Familie deshalb ohne entsperrten Vault. Das ist eine bewusste Ausnahme (Till, 29.11.2026), die NUR für diese
Funktion gilt, nicht für Oberfläche oder Agenten-Werkzeuge. Damit sie harmlos bleibt:

- Der Filter ist fest `visibility = 'all'` (nicht `visible_sql` eines Nutzers). Private und „Nur Beteiligte“-Termine kommen
  nie vor, auch nicht als „belegt“.
- Die Ausgabe hat nur diese Felder je Termin: `all_day`, `time`, `title` (gekürzt), `colors`. Kein Ort, keine Notiz, kein
  Kalendername, keine Personennamen, keine IDs.
- Serien sind aufgelöst und Ausnahmen (verschoben, abgesagt) beachtet: dieselbe Auflösung wie in der Oberfläche
  (`events_query.events_in_window`).
- Abo-Termine (Google, Apple) zählen mit, weil sie `visibility = 'all'` haben.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from hydrahive.db.connection import db

from .events_query import events_in_window
from .timeutil import family_tzid, get_tz, to_wall

MAX_PER_DAY = 8
MAX_TITLE = 60

# Fester Filter auf dem Stammtermin `e` (kein Nutzer, keine Parameter). Der Test „Gegenprobe“ tauscht ihn gegen `1 = 1` aus.
ALL_ONLY_SQL = "e.visibility = 'all'"


def _short(title: str) -> str:
    title = " ".join((title or "").split())
    return title if len(title) <= MAX_TITLE else title[: MAX_TITLE - 1].rstrip() + "…"


def _wall(e: dict, ftz) -> tuple[datetime, datetime]:
    """Beginn und Ende als Wandzeit in der Zeitzone der FAMILIE (`start_local` steht in der Zone des Termins, z. B. aus einem Abo)."""
    return to_wall(e["start_utc"], ftz), to_wall(e["end_utc"], ftz)


def _days(e: dict, ftz) -> tuple[date, date]:
    """Erster und letzter Tag (einschließlich), den der Termin belegt. Endet er genau um 00:00, gehört dieser Tag nicht mehr dazu."""
    if e["all_day"]:
        return date.fromisoformat(e["start_date"]), date.fromisoformat(e["end_date"])
    start, end = _wall(e, ftz)
    first = start.date()
    last = end.date()
    if last > first and end.hour == 0 and end.minute == 0:
        last -= timedelta(days=1)
    return first, last


def _colors(e: dict) -> list[str]:
    own = [p["color"] for p in e["persons"] if p.get("color")]
    return own or [e["display_color"]]


def _item(e: dict, day: date, ftz) -> dict:
    first, _ = _days(e, ftz)
    # Ein Termin mit Uhrzeit, der an einem früheren Tag begonnen hat, läuft an diesem Tag durch: dann ohne Uhrzeit.
    all_day = bool(e["all_day"]) or first != day
    time = None if all_day else _wall(e, ftz)[0].strftime("%H:%M")
    return {"all_day": all_day, "time": time, "title": _short(e["title"]), "colors": _colors(e)}


def wall_today(now: datetime | None = None) -> dict:
    """`{"today": [...], "tomorrow": [...], "more": {"today": n, "tomorrow": n}, "timezone": "Europe/Berlin"}`.

    `now`: Zeitpunkt (ohne Zeitzone gilt UTC); Standard: jetzt. „Heute“ ist der Tag in der Zeitzone der Familie."""
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
    with db() as conn:
        tzid = family_tzid(conn)
        ftz = get_tz(tzid)
        today = now.astimezone(ftz).date()
        tomorrow = today + timedelta(days=1)
        data = events_in_window(conn, today.isoformat(), (today + timedelta(days=2)).isoformat(), ALL_ONLY_SQL, (), "")
    out: dict = {"today": [], "tomorrow": [], "more": {"today": 0, "tomorrow": 0}, "timezone": tzid}
    for key, day in (("today", today), ("tomorrow", tomorrow)):
        items = [_item(e, day, ftz) for e in data["events"] if _days(e, ftz)[0] <= day <= _days(e, ftz)[1]]
        # Ganztägige zuerst, dann nach Uhrzeit (die Reihenfolge aus der Abfrage bleibt bei Gleichstand).
        items.sort(key=lambda i: (not i["all_day"], i["time"] or ""))
        out[key] = items[:MAX_PER_DAY]
        out["more"][key] = max(0, len(items) - MAX_PER_DAY)
    return out
