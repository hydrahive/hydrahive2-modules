"""Familie: gemeinsames Dach für Personen, Kalender und Termine (Teil 1: Personen und Kalender-Verwaltung)."""

from __future__ import annotations

from .routes import router


def register(ctx) -> None:
    ctx.register_router(router)
    ctx.register_migrations("migrations")
