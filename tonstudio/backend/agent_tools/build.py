"""Gemeinsame Hülle aller Werkzeuge: Rechte prüfen, neben dem Event-Loop arbeiten, Ablehnungen als Antwort."""
from __future__ import annotations

import asyncio
import inspect
from collections.abc import Awaitable, Callable

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from .foreign import HINT
from .scope import Refused, project

# (Argumente, Projekt des Laufs, Lauf) → Antwort. Was auf andere Programme wartet, ist ``async``: Bricht der Lauf ab, enden sie mit.
Run = Callable[[dict, str, ToolContext], str | Awaitable[str | dict]]


def tool(name: str, description: str, properties: dict, required: list[str], run: Run) -> Tool:
    async def execute(args: dict, ctx: ToolContext) -> ToolResult:
        given = args if isinstance(args, dict) else {}
        try:
            if inspect.iscoroutinefunction(run):
                return ToolResult.ok(await run(given, await asyncio.to_thread(project, ctx), ctx))
            return ToolResult.ok(await asyncio.to_thread(lambda: run(given, project(ctx), ctx)))
        except Refused as e:
            return ToolResult.fail(str(e))
    schema = {"type": "object", "properties": properties, "required": required, "additionalProperties": False}
    return Tool(name=name, description=description, schema=schema, execute=execute, category="tonstudio", prompt_hint=HINT)
