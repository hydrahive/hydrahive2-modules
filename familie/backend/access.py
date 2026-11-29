"""Rechte des Moduls Familie.

Eine Familie pro Instanz. Mitglied ist, wer in der Personenliste mit seinem Konto (feste Nutzer-Id) verknüpft ist.
Admins richten die Familie ein (Personen schreiben, Konten verknüpfen), sehen Termine aber nur über ihre eigene
Verknüpfung – die Admin-Rolle hebt die Sichtbarkeit später nicht auf.
"""
from __future__ import annotations

import sqlite3
from typing import Annotated

from fastapi import Depends, status
from hydrahive.api.middleware.auth import AuthPrincipal, require_principal
from hydrahive.api.middleware.errors import coded

Principal = Annotated[AuthPrincipal, Depends(require_principal)]

NOT_LINKED = "nicht_verknuepft"


def linked_person(conn: sqlite3.Connection, principal: AuthPrincipal) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM module_familie_persons WHERE user_id = ?", (principal.user_id,)
    ).fetchone()


def require_admin(principal: AuthPrincipal) -> None:
    if principal.role != "admin":
        raise coded(status.HTTP_403_FORBIDDEN, "admin_only")


def require_member_or_admin(conn: sqlite3.Connection, principal: AuthPrincipal) -> sqlite3.Row | None:
    """Verknüpfte Person; Admins ohne Verknüpfung dürfen zum Einrichten trotzdem durch (Rückgabe None)."""
    person = linked_person(conn, principal)
    if person is None and principal.role != "admin":
        raise coded(status.HTTP_403_FORBIDDEN, NOT_LINKED)
    return person


def require_member(conn: sqlite3.Connection, principal: AuthPrincipal) -> sqlite3.Row:
    """Für Termine: nur wer mit einer Person verknüpft ist. Auch Admins ohne Verknüpfung sehen keine Termine."""
    person = linked_person(conn, principal)
    if person is None:
        raise coded(status.HTTP_403_FORBIDDEN, NOT_LINKED)
    return person
