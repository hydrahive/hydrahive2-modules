"""Gemeinsames für alle Agentenwerkzeuge der 3D-Werkstatt (`tools.py`, `printprep_tools.py`): Capability-Prüfung,
Fehlerantwort, Workspace-Pfad. Eigene Datei, damit beide Werkzeug-Module sie importieren können, ohne sich
gegenseitig zu importieren (Vermeidung eines Zirkelimports).
"""
from __future__ import annotations

from pathlib import Path

from hydrahive.tools.base import ToolContext, ToolResult

from .errors import Bild3dError

CAPABILITY = "bild3d.agents"


def fail(err: Bild3dError) -> ToolResult:
    return ToolResult.fail(f"{err.code}: {err.text()}", code=err.code)


def require_allowed(ctx: ToolContext) -> str:
    """Stabile Nutzer-ID des Laufs. Unbekannter Nutzer oder fehlende Freigabe: `Bild3dError`."""
    from hydrahive.access import check

    user_id = check.user_id_for(ctx.user_id)
    if not user_id:
        raise Bild3dError("bild3d_user_unknown")
    if not check.can_use_as(ctx.user_id, CAPABILITY):
        raise Bild3dError("bild3d_forbidden")
    return user_id


def workspace_of(ctx: ToolContext) -> Path:
    return Path(ctx.workspace).resolve()
