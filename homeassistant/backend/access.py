"""Freigabe homeassistant.control für die Schalt-Route (Core: docs/specs/access-groups.md).

Mit neuem Core prüft require_capability die Freigabe. Mit einem Core ohne
Freigaben-System (vor HydraHive-Core mit hydrahive.access) bleibt es beim
bisherigen Verhalten: angemeldet reicht. So läuft das Modul auf beiden Ständen.
"""
from __future__ import annotations

from typing import Annotated

from fastapi import Depends, status

from hydrahive.api.middleware.auth import require_auth
from hydrahive.api.middleware.errors import coded

try:
    from hydrahive.access.deps import require_capability
except ImportError:  # Core ohne Freigaben-System
    require_capability = None

CONTROL = "homeassistant.control"
SERVER_ADMIN = "homeassistant.server_admin"

if require_capability is not None:
    Control = Annotated[object, Depends(require_capability(CONTROL))]
    _capability = require_capability(SERVER_ADMIN)
else:
    Control = Annotated[tuple[str, str], Depends(require_auth)]
    _capability = None


def _admin_only(auth: tuple[str, str]) -> tuple[str, str]:
    username, role = auth
    if role != "admin":
        raise coded(status.HTTP_403_FORBIDDEN, "admin_only")
    return username, role


if _capability is not None:
    def _server_admin(
        auth: Annotated[tuple[str, str], Depends(require_auth)],
        _cap: Annotated[object, Depends(_capability)],
    ) -> tuple[str, str]:
        """Server-Verwaltung: Rolle admin ist die feste Untergrenze UND die Freigabe
        homeassistant.server_admin muss bestehen. Der Core behandelt nicht deklarierte
        Funktionen als offen — wer hier durchkommt, startet VMs und laedt Gigabytes."""
        return _admin_only(auth)
else:
    def _server_admin(
        auth: Annotated[tuple[str, str], Depends(require_auth)],
    ) -> tuple[str, str]:
        return _admin_only(auth)


ServerAdmin = Annotated[tuple[str, str], Depends(_server_admin)]
