"""Gemeinsame Hülle aller Werkzeuge: Rechte prüfen, neben dem Event-Loop arbeiten, Ablehnungen als Antwort."""
from __future__ import annotations

import asyncio
from collections.abc import Callable

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from .foreign import HINT
from .scope import Refused, project

# (Argumente, Projekt des Laufs, Lauf) → Antwort
Run = Callable[[dict, str, ToolContext], str]


def tool(name: str, description: str, properties: dict, required: list[str], run: Run) -> Tool:
    async def execute(args: dict, ctx: ToolContext) -> ToolResult:
        try:
            return ToolResult.ok(await asyncio.to_thread(lambda: run(args if isinstance(args, dict) else {}, project(ctx), ctx)))
        except Refused as e:
            return ToolResult.fail(str(e))
    schema = {"type": "object", "properties": properties, "required": required, "additionalProperties": False}
    return Tool(name=name, description=description, schema=schema, execute=execute, category="tonstudio", prompt_hint=HINT)
