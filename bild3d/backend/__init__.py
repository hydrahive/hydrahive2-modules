"""3D-Werkstatt (bild3d): Bild → 3D-Modell (.glb) im Workspace, Aufträge im Hintergrund gegen ein austauschbares Backend."""
from __future__ import annotations

from .engine import tick
from .routes import router
from .tools import ALL_TOOLS

__all__ = ["register", "router"]

JOB_INTERVAL_SECONDS = 5.0


def register(ctx) -> None:
    ctx.register_migrations("migrations")
    ctx.register_router(router)            # Seite „3D-Werkstatt“: Liste, Modell, Abbruch (der Kern prüft module.bild3d)
    # Der periodische Job treibt die Aufträge voran; der Zustand liegt in der Datenbank, ein Neustart verliert nichts.
    ctx.register_job("tick", tick, interval_seconds=JOB_INTERVAL_SECONDS, initial_delay_seconds=5.0)
    for tool in ALL_TOOLS:
        ctx.register_tool(tool)
