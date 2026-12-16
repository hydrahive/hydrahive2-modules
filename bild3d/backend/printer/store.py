"""Persistenz der Drucker (Tabelle `module_bild3d_printers`). Alle Abfragen sind parametrisiert.

Der Zugangscode steht hier NICHT -- er liegt im Kern-Credential-Store (`printer.credentials`). Diese Tabelle hält nur
Stammdaten, Zertifikats-Fingerprint (TOFU) und den zuletzt gesehenen Rohstatus.
"""
from __future__ import annotations

import uuid
from typing import Any

from hydrahive.db.connection import db

from .. import clock

_SETTABLE = frozenset({"name", "host", "model", "cert_fingerprint", "last_status_json", "last_seen_at", "notified_json"})


def create(*, owner: str, owner_username: str, name: str, host: str, serial: str, model: str = "") -> str:
    printer_id = str(uuid.uuid4())
    now = clock.now()
    with db() as conn:
        conn.execute(
            "INSERT INTO module_bild3d_printers "
            "(id, owner, owner_username, name, host, serial, model, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (printer_id, owner, owner_username, name, host, serial, model, now, now),
        )
    return printer_id


def get_owned(owner: str, printer_id: str) -> dict[str, Any] | None:
    """Nur wenn der Drucker diesem Nutzer gehört; sonst `None` (kein Hinweis, ob es ihn überhaupt gibt)."""
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM module_bild3d_printers WHERE id = ? AND owner = ?", (printer_id, owner),
        ).fetchone()
    return dict(row) if row else None


def list_owned(owner: str) -> list[dict[str, Any]]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM module_bild3d_printers WHERE owner = ? ORDER BY created_at DESC, id", (owner,),
        ).fetchall()
    return [dict(r) for r in rows]


def list_all() -> list[dict[str, Any]]:
    """Für den Status-Poller: alle angelegten Drucker, unabhängig vom Besitzer."""
    with db() as conn:
        rows = conn.execute("SELECT * FROM module_bild3d_printers ORDER BY created_at, id").fetchall()
    return [dict(r) for r in rows]


def update(printer_id: str, **fields: Any) -> bool:
    bad = set(fields) - _SETTABLE
    if bad:
        raise ValueError(f"nicht erlaubte Felder: {sorted(bad)}")
    if not fields:
        return False
    cols = list(fields)
    sets = ", ".join(f"{c} = ?" for c in cols)
    with db() as conn:
        result = conn.execute(
            f"UPDATE module_bild3d_printers SET {sets}, updated_at = ? WHERE id = ?",
            (*(fields[c] for c in cols), clock.now(), printer_id),
        )
    return result.rowcount == 1


def delete_owned(owner: str, printer_id: str) -> bool:
    with db() as conn:
        result = conn.execute(
            "DELETE FROM module_bild3d_printers WHERE id = ? AND owner = ?", (printer_id, owner),
        )
    return result.rowcount == 1
