"""Familie: gemeinsames Dach für Personen, Kalender und Termine (Teil 1: Personen und Kalender-Verwaltung)."""

from __future__ import annotations

from .routes import router
from .tools_read import TOOL as READ_TOOL
from .tools_write import TOOL as WRITE_TOOL


def register(ctx) -> None:
    ctx.register_router(router)
    ctx.register_migrations("migrations")
    ctx.register_tool(READ_TOOL)
    ctx.register_tool(WRITE_TOOL)
