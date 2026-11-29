"""Familie: gemeinsames Dach für Personen, Kalender und Termine (Teil 1: Personen und Kalender-Verwaltung)."""

from __future__ import annotations

from .abo import INTERVAL_SECONDS, refresh_all
from .routes import router
from .tools_read import TOOL as READ_TOOL
from .tools_write import TOOL as WRITE_TOOL


def register(ctx) -> None:
    ctx.register_router(router)
    ctx.register_migrations("migrations")
    ctx.register_tool(READ_TOOL)
    ctx.register_tool(WRITE_TOOL)
    # Abos holen: alle 30 Minuten, erster Lauf kurz nach dem Start (Kern: hydrahive.modules.jobs, ein Task je Job,
    # Fehler je Tick isoliert, stoppt beim Shutdown).
    ctx.register_job("refresh_subscriptions", refresh_all, interval_seconds=INTERVAL_SECONDS,
                     initial_delay_seconds=60.0)
