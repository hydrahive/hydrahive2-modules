"""3D-Werkstatt (bild3d): Bild → 3D-Modell (.glb) im Workspace, Aufträge im Hintergrund gegen ein austauschbares Backend."""
from __future__ import annotations

from .engine import tick
from .printer import PRINTER_TOOLS
from .printer import router as printer_router
from .printer import tick as printer_tick
from .printer.poller import POLL_INTERVAL_SECONDS
from .printprep_engine import tick as printprep_tick
from .printprep_routes import router as printprep_router
from .routes import router
from .tools import ALL_TOOLS

__all__ = ["register", "router", "printer_router"]

JOB_INTERVAL_SECONDS = 5.0
PRINTPREP_JOB_INTERVAL_SECONDS = 5.0


def register(ctx) -> None:
    ctx.register_migrations("migrations")
    ctx.register_router(router)            # Seite „3D-Werkstatt“: Liste, Modell, Abbruch (der Kern prüft module.bild3d)
    ctx.register_router(printer_router)    # Drucker-Verwaltung (S4a), eigener Router, dieselbe Freigabe module.bild3d
    # Der periodische Job treibt die Aufträge voran; der Zustand liegt in der Datenbank, ein Neustart verliert nichts.
    ctx.register_job("tick", tick, interval_seconds=JOB_INTERVAL_SECONDS, initial_delay_seconds=5.0)
    # Status-Poller der Drucker (S4a): fragt alle angelegten Drucker periodisch per MQTT ab.
    ctx.register_job("printer_poll", printer_tick, interval_seconds=POLL_INTERVAL_SECONDS, initial_delay_seconds=10.0)
    ctx.register_router(printprep_router)  # S1: "Für den Druck vorbereiten" (gleiche Freigabe, eigener Router)
    # S1: "Für den Druck vorbereiten" (Blender) – eigener Job, läuft unabhängig vom Bild→3D-Job.
    ctx.register_job("printprep_tick", printprep_tick, interval_seconds=PRINTPREP_JOB_INTERVAL_SECONDS,
                     initial_delay_seconds=5.0)
    for tool in ALL_TOOLS:
        ctx.register_tool(tool)
    for tool in PRINTER_TOOLS:
        ctx.register_tool(tool)
