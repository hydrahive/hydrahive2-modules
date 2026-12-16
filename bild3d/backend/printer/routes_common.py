"""Gemeinsame Helfer der Drucker-Routen (`routes.py`, `routes_print.py`): Freigabe, Besitz, Zugangscode, Workspace.

Freigabe wie der Rest des Moduls: `module.bild3d` (admin_only), zweite Prüfung hier wie `routes.py` `_who`
(falls der Router je anders eingehängt wird).
"""
from __future__ import annotations

from pathlib import Path
from typing import Annotated

from fastapi import Depends, status
from hydrahive.api.middleware.auth import AuthPrincipal, require_principal_or_query, require_session_principal
from hydrahive.api.middleware.errors import coded

from ..errors import Bild3dError
from . import credentials, store

CAPABILITY = "module.bild3d"


def _who(principal: Annotated[AuthPrincipal, Depends(require_principal_or_query)]) -> AuthPrincipal:
    from hydrahive.access import check

    if check.level(user_id=principal.user_id, role=principal.role, capability=CAPABILITY) is None:
        raise coded(status.HTTP_403_FORBIDDEN, "capability_denied", capability=CAPABILITY)
    return principal


Who = Annotated[AuthPrincipal, Depends(_who)]


def _who_session(principal: Annotated[AuthPrincipal, Depends(require_session_principal)]) -> AuthPrincipal:
    """Wie `_who`, aber NUR mit Login-Sitzung (JWT): kein API-Key, kein `?token=`.

    Für alles, was den Drucker physisch bewegt oder Dateien auf ihn schiebt (Druck, Fortsetzen, Pause, Stopp,
    Upload). Sicherheits-Review PR #504, M1: Ein Agent mit einem Credential-Profil auf die eigene HydraHive-API
    (fetch_url) käme sonst mit `confirm=true` doch zum Druckstart. `confirm` schützt nur vor Versehen.
    """
    return _who(principal)


SessionWho = Annotated[AuthPrincipal, Depends(_who_session)]


def _err(err: Bild3dError, *, status_code: int = status.HTTP_400_BAD_REQUEST):
    raise coded(status_code, err.code) from None


def _owned_or_404(who: AuthPrincipal, printer_id: str) -> dict:
    printer = store.get_owned(who.user_id, printer_id)
    if printer is None:
        raise coded(status.HTTP_404_NOT_FOUND, "bild3d_printer_not_found")
    return printer


def _workspace(who: AuthPrincipal, project_id: str) -> Path:
    """Workspace des Projekts, nur für Mitglieder; sonst 404 (auch bei ungültiger Kennung) -- wie `routes.py`."""
    from hydrahive.projects._config_io import list_for_user
    from hydrahive.projects._paths import ensure_workspace

    if not any(p.get("id") == project_id for p in list_for_user(who.username)):
        raise coded(status.HTTP_404_NOT_FOUND, "project_not_found")
    return ensure_workspace(project_id).resolve()


def _access_code_or_400(who: AuthPrincipal, printer: dict) -> str:
    code = credentials.get_access_code(who.username, printer["id"])
    if not code:
        _err(Bild3dError("bild3d_printer_code_missing"))
    return code
