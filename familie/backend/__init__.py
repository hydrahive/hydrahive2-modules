"""Familie: gemeinsames Dach für Personen, Kalender und Termine (Teil 1: Personen und Kalender-Verwaltung)."""

from __future__ import annotations

from .abo import INTERVAL_SECONDS, refresh_all
from .routes import router


def register(ctx) -> None:
    ctx.register_router(router)
    ctx.register_migrations("migrations")
    # Abos holen: alle 30 Minuten, erster Lauf kurz nach dem Start (Kern: hydrahive.modules.jobs, ein Task je Job,
    # Fehler je Tick isoliert, stoppt beim Shutdown).
    ctx.register_job("refresh_subscriptions", refresh_all, interval_seconds=INTERVAL_SECONDS,
                     initial_delay_seconds=60.0)
