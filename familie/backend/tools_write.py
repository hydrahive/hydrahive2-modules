"""Werkzeug familie_termin_anlegen: legt einen Termin im Namen des Sitzungsbesitzers an.

Es läuft derselbe Weg wie in der Oberfläche (`events.create_event`): Mitgliedschaft, Kalenderprüfung (nur lokale
Kalender, keine Abos), Personenprüfung. Der Termin gilt als vom Sitzungsbesitzer angelegt; beteiligt sind die
genannten Personen und der Sitzungsbesitzer selbst. Standard-Sichtbarkeit ist `participants` – „alle“ oder „privat“
nur, wenn der Aufruf es ausdrücklich verlangt, damit ein Arzttermin nie aus Versehen bei allen landet.
Keine Wiederholungen in Etappe 1.
"""
from __future__ import annotations

import asyncio
from datetime import datetime, timedelta

from fastapi import HTTPException
from hydrahive.db.connection import db
from hydrahive.tools.base import Tool, ToolContext, ToolResult
from pydantic import ValidationError

from . import events
from .access import linked_person
from .models import EventIn
from .tools_common import message_for, parse_day, principal_for

DEFAULT_MINUTES = 60
_VISIBILITY = {"alle": "all", "all": "all", "nur_beteiligte": "participants", "participants": "participants",
               "privat": "private", "private": "private"}

_DESCRIPTION = (
    "Legt einen Termin im Familienkalender an (z. B. „Trag Oma Dienstag 10 Uhr Augenarzt ein“). Rechne Wochentage "
    "und „morgen“ vorher in ein konkretes Datum um. Der Termin gehört dem Nutzer der Sitzung; beteiligt sind die "
    "genannten Personen und der Nutzer selbst. Ohne Angabe ist er nur für Beteiligte sichtbar – setze "
    "sichtbarkeit='alle' oder 'privat' NUR, wenn der Nutzer es ausdrücklich sagt. Wiederholungen gibt es hier nicht. "
    "Abo-Kalender (nur lesend) sind nicht möglich. Zeiten sind Ortszeit der Familie."
)
_SCHEMA = {
    "type": "object",
    "properties": {
        "titel": {"type": "string", "description": "Titel des Termins, z. B. 'Augenarzt' (Pflicht, höchstens 200 Zeichen)."},
        "start": {"type": "string", "description": "Beginn: 'JJJJ-MM-TT HH:MM' (mit Uhrzeit) oder 'JJJJ-MM-TT' bei ganztägig (Pflicht)."},
        "ende": {"type": "string", "description": "Optional: Ende, gleiches Format wie start. Ohne Angabe 60 Minuten nach dem Beginn; "
                                                  "bei ganztägig der letzte Tag einschließlich (Standard: ein Tag)."},
        "ganztaegig": {"type": "boolean", "description": "true = ganztägiger Termin (dann nur Datum bei start/ende)."},
        "personen": {"type": "array", "items": {"type": "string"},
                     "description": "Optional: Namen der beteiligten Personen wie in der Familie, z. B. ['Oma']."},
        "kalender": {"type": "string", "description": "Optional: Name eines lokalen Kalenders. Ohne Angabe: der einzige lokale Kalender."},
        "sichtbarkeit": {"type": "string", "enum": ["nur_beteiligte", "alle", "privat"],
                         "description": "Standard 'nur_beteiligte'. 'alle'/'privat' nur auf ausdrücklichen Wunsch des Nutzers."},
        "ort": {"type": "string", "description": "Optional: Ort (höchstens 300 Zeichen)."},
        "notiz": {"type": "string", "description": "Optional: Notiz (höchstens 5000 Zeichen)."},
    },
    "required": ["titel", "start"],
}


def _moment(value: object, all_day: bool) -> tuple[str, str] | None:
    """(Datum, Uhrzeit oder '') aus 'JJJJ-MM-TT' bzw. 'JJJJ-MM-TT HH:MM' / '…THH:MM'; sonst None."""
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip().replace("T", " ")
    day, _, clock = text.partition(" ")
    if parse_day(day) is None:
        return None
    if all_day:
        return day, ""
    try:
        datetime.strptime(clock.strip()[:5], "%H:%M")
    except ValueError:
        return None
    return day, clock.strip()[:5]


def _names(conn, table: str) -> str:
    order = "sort, name" if table.endswith("persons") else "name"
    return ", ".join(r["name"] for r in conn.execute(f"SELECT name FROM {table} ORDER BY {order}")) or "–"


def _resolve(conn, args: dict, owner: int | None):
    """(calendar_id, person_ids) oder Fehlertext."""
    wanted = (args.get("kalender") or "").strip()
    if wanted:
        rows = conn.execute("SELECT * FROM module_familie_calendars WHERE lower(name) = lower(?)", (wanted,)).fetchall()
        if len(rows) != 1:
            return f"Kalender '{wanted}' nicht eindeutig gefunden. Bekannt: {_names(conn, 'module_familie_calendars')}."
        cal = rows[0]
        if cal["kind"] != "local":
            return f"Kalender '{wanted}' ist ein Abo (nur lesend). Bitte einen lokalen Kalender wählen."
    else:
        locals_ = conn.execute("SELECT * FROM module_familie_calendars WHERE kind = 'local' ORDER BY id").fetchall()
        if len(locals_) != 1:
            return ("Bitte einen Kalender angeben. Bekannt: "
                    f"{', '.join(r['name'] for r in locals_) or 'noch keiner angelegt'}.")
        cal = locals_[0]
    ids: list[int] = [owner] if owner is not None else []
    named = args.get("personen") or []
    if not isinstance(named, list):
        return "Personen bitte als Liste von Namen angeben."
    for name in named:
        if not isinstance(name, str) or not name.strip():
            return "Personen bitte als Liste von Namen angeben."
        rows = conn.execute("SELECT id FROM module_familie_persons WHERE lower(name) = lower(?)", (name.strip(),)).fetchall()
        if len(rows) != 1:
            return (f"Person '{name.strip()}' nicht gefunden. Bekannt: {_names(conn, 'module_familie_persons')}."
                    if not rows else f"Person '{name.strip()}' ist nicht eindeutig.")
        ids.append(rows[0]["id"])
    return cal["id"], sorted(set(ids))


def _run(args: dict, ctx: ToolContext) -> ToolResult:
    principal = principal_for(ctx)
    if principal is None:
        return ToolResult.fail("Kein Benutzerkontext – es kann nichts angelegt werden.")
    title = args.get("titel")
    if not isinstance(title, str) or not title.strip():
        return ToolResult.fail("'titel' fehlt.")
    all_day = args.get("ganztaegig") is True
    start = _moment(args.get("start"), all_day)
    if start is None:
        return ToolResult.fail("'start' nicht lesbar. Format: 'JJJJ-MM-TT HH:MM' (ganztägig: 'JJJJ-MM-TT').")
    end = _moment(args.get("ende"), all_day) if args.get("ende") else None
    if args.get("ende") and end is None:
        return ToolResult.fail("'ende' nicht lesbar. Format wie bei 'start'.")
    raw_vis = args.get("sichtbarkeit")
    if raw_vis is None:
        visibility = "participants"                        # Standard: nie aus Versehen für alle
    else:
        visibility = _VISIBILITY.get(str(raw_vis).strip().lower())
        if visibility is None:
            return ToolResult.fail("'sichtbarkeit' muss 'nur_beteiligte', 'alle' oder 'privat' sein.")
    try:
        with db() as conn:
            me = linked_person(conn, principal)
            if me is None:                                  # gleiche Regel wie in der Oberfläche (require_member)
                return ToolResult.fail(message_for(HTTPException(403, {"code": "nicht_verknuepft"})))
            resolved = _resolve(conn, args, me["id"])
        if isinstance(resolved, str):
            return ToolResult.fail(resolved)
        calendar_id, person_ids = resolved
        fields: dict = {}
        if all_day:
            last = end[0] if end else start[0]
            fields = {"all_day": True, "start_date": start[0], "end_date": last}
        else:
            begin = datetime.fromisoformat(f"{start[0]}T{start[1]}")
            finish = datetime.fromisoformat(f"{end[0]}T{end[1]}") if end else begin + timedelta(minutes=DEFAULT_MINUTES)
            fields = {"start_local": begin.isoformat(timespec="minutes"), "end_local": finish.isoformat(timespec="minutes")}
        body = EventIn(calendar_id=calendar_id, title=title, location=str(args.get("ort") or ""),
                       note=str(args.get("notiz") or ""), visibility=visibility, person_ids=person_ids, **fields)
        out = events.create_event(body, principal)
    except HTTPException as exc:
        return ToolResult.fail(message_for(exc))
    except ValidationError as exc:
        return ToolResult.fail("Angaben ungültig: " + "; ".join(str(e["msg"]) for e in exc.errors()))
    label = {"all": "für alle sichtbar", "participants": "nur für Beteiligte sichtbar", "private": "privat"}[out["visibility"]]
    who = ", ".join(" ".join(p["name"].split()) for p in out["persons"]) or "niemand"
    when = (f"{out['start_date']} ganztägig" if out["all_day"] else f"{out['start_local'].replace('T', ' ')} – "
            f"{out['end_local'].replace('T', ' ')}")
    return ToolResult.ok(f"Termin angelegt: {' '.join(out['title'].split())} | {when} | Personen: {who} | {label}",
                         event_id=out["id"], visibility=out["visibility"])


async def _execute(args: dict, ctx: ToolContext) -> ToolResult:
    return await asyncio.to_thread(_run, args or {}, ctx)


TOOL = Tool(name="familie_termin_anlegen", description=_DESCRIPTION, schema=_SCHEMA, execute=_execute, category="personal")
