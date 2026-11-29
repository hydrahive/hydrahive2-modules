"""Werkzeug familie_termine_lesen: Termine der Familie in einem Zeitraum – nur, was der Sitzungsbesitzer sehen darf."""
from __future__ import annotations

import asyncio
from datetime import timedelta

from fastapi import HTTPException
from hydrahive.db.connection import db
from hydrahive.tools.base import Tool, ToolContext, ToolResult

from . import events_query
from .tools_common import NOT_LINKED_TEXT, message_for, parse_day, principal_for

MAX_EVENTS = 200

_DESCRIPTION = (
    "Liest die Termine der Familie (Familienkalender) in einem Zeitraum. Du siehst nur Termine, die der Nutzer der "
    "Sitzung selbst sehen darf – private Termine anderer und Termine, bei denen er nicht beteiligt ist und die nicht "
    "für alle freigegeben sind, kommen nie vor. Serien sind aufgelöst. Nutze das für Fragen wie „Was steht diese "
    "Woche an?“ oder „Hat Oma nächste Woche einen Arzttermin?“. Zeiten sind Ortszeit der Familie."
)
_SCHEMA = {
    "type": "object",
    "properties": {
        "von": {"type": "string", "description": "Erster Tag, JJJJ-MM-TT (Pflicht)."},
        "bis": {"type": "string", "description": "Letzter Tag einschließlich, JJJJ-MM-TT (Pflicht, höchstens etwa "
                                                  "zwei Jahre nach 'von')."},
        "person": {"type": "string", "description": "Optional: nur Termine dieser Person (Name wie in der Familie)."},
        "kalender": {"type": "string", "description": "Optional: nur Termine dieses Kalenders (Name)."},
    },
    "required": ["von", "bis"],
}


def _line(e: dict) -> str:
    if e["all_day"]:
        span = e["start_date"] if e["end_date"] == e["start_date"] else f"{e['start_date']} bis {e['end_date']}"
        when = f"{span} ganztägig"
    else:
        day, start = e["start_local"].split("T")
        end_day, end = e["end_local"].split("T")
        when = f"{day} {start}–{end}" if day == end_day else f"{day} {start} – {end_day} {end}"
    parts = [when, e["title"]]
    if e["location"]:
        parts.append(f"Ort: {e['location']}")
    if e["persons"]:
        parts.append("Personen: " + ", ".join(p["name"] for p in e["persons"]))
    if e["recurring"]:
        parts.append("(Serie)")
    return " | ".join(parts)


def _lookup(conn, table: str, name: str):
    rows = conn.execute(f"SELECT id, name FROM {table} WHERE lower(name) = lower(?)", (name.strip(),)).fetchall()
    return rows


def _run(args: dict, ctx: ToolContext) -> ToolResult:
    principal = principal_for(ctx)
    if principal is None:
        return ToolResult.fail("Kein Benutzerkontext – Termine sind nicht lesbar.")
    first, last = parse_day(args.get("von")), parse_day(args.get("bis"))
    if first is None or last is None:
        return ToolResult.fail("'von' und 'bis' sind nötig, Format JJJJ-MM-TT.")
    if last < first:
        return ToolResult.fail("'bis' liegt vor 'von'.")
    person_id = calendar_id = None
    try:
        with db() as conn:
            if (args.get("person") or "").strip():
                found = _lookup(conn, "module_familie_persons", args["person"])
                if len(found) != 1:
                    names = [r["name"] for r in conn.execute("SELECT name FROM module_familie_persons ORDER BY sort, name")]
                    return ToolResult.fail(f"Person '{args['person']}' nicht eindeutig gefunden. Bekannt: {', '.join(names) or '–'}.")
                person_id = found[0]["id"]
            if (args.get("kalender") or "").strip():
                found = _lookup(conn, "module_familie_calendars", args["kalender"])
                if len(found) != 1:
                    names = [r["name"] for r in conn.execute("SELECT name FROM module_familie_calendars ORDER BY name")]
                    return ToolResult.fail(f"Kalender '{args['kalender']}' nicht eindeutig gefunden. Bekannt: {', '.join(names) or '–'}.")
                calendar_id = found[0]["id"]
        # [von, bis) in der Oberfläche; für das Werkzeug ist 'bis' ein einschließlich gemeinter Tag.
        result = events_query.list_events(principal, first.isoformat(), (last + timedelta(days=1)).isoformat(),
                                          calendar_id, person_id)
    except HTTPException as exc:
        return ToolResult.fail(message_for(exc))
    items = result["events"]
    shown = items[:MAX_EVENTS]
    lines = [_line(e) for e in shown]
    note = []
    if len(items) > len(shown):
        note.append(f"… {len(items) - len(shown)} weitere Termine nicht angezeigt (Zeitraum verkleinern).")
    if result.get("truncated"):
        note.append("Hinweis: Sehr lange Serien wurden gekürzt.")
    if not lines:
        return ToolResult.ok(f"Keine Termine von {first} bis {last}.", count=0)
    return ToolResult.ok("\n".join([f"{len(shown)} Termine von {first} bis {last}:", *lines, *note]), count=len(shown))


async def _execute(args: dict, ctx: ToolContext) -> ToolResult:
    return await asyncio.to_thread(_run, args or {}, ctx)


TOOL = Tool(name="familie_termine_lesen", description=_DESCRIPTION, schema=_SCHEMA, execute=_execute, category="personal")

__all__ = ["TOOL", "NOT_LINKED_TEXT", "MAX_EVENTS"]
