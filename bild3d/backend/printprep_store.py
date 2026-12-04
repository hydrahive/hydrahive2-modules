"""Persistenz der Druck-Aufträge (Tabelle `module_bild3d_printprep`), nach dem Muster von `store.py`.

Zustandswechsel laufen immer als „Vergleichen und Setzen“ (`cas`): `UPDATE … WHERE id = ? AND state IN (…)`. So kann
ein Abbruch nie von einem späteren Fortschritt überschrieben werden und zwei Ticks können nicht denselben Auftrag
doppelt starten.
"""
from __future__ import annotations

import uuid
from typing import Any

from hydrahive.db.connection import db

from . import clock

ACTIVE = ("queued", "running")
FINAL = ("done", "failed", "cancelled")
_SETTABLE = frozenset({"state", "report_json", "error_code", "error_text", "started_at", "finished_at"})


def create(*, user_id: str, username: str, workspace: str, model: str, params_json: str) -> str:
    job_id = str(uuid.uuid4())
    now = clock.now()
    with db() as conn:
        conn.execute(
            "INSERT INTO module_bild3d_printprep (id, user_id, username, workspace, model, params_json, state, "
            "created_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)",
            (job_id, user_id, username, workspace, model, params_json, now),
        )
    return job_id


def get(job_id: str) -> dict[str, Any] | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM module_bild3d_printprep WHERE id = ?", (job_id,)).fetchone()
    return dict(row) if row else None


def get_owned(user_id: str, workspace: str, job_id: str) -> dict[str, Any] | None:
    """Nur wenn Nutzer UND Workspace passen; sonst `None` (kein Hinweis, ob es den Auftrag gibt)."""
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM module_bild3d_printprep WHERE id = ? AND user_id = ? AND workspace = ?",
            (job_id, user_id, workspace),
        ).fetchone()
    return dict(row) if row else None


def list_owned(user_id: str, workspace: str, limit: int = 20) -> list[dict[str, Any]]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM module_bild3d_printprep WHERE user_id = ? AND workspace = ? ORDER BY created_at DESC, id "
            "LIMIT ?", (user_id, workspace, limit),
        ).fetchall()
    return [dict(r) for r in rows]


def queued() -> list[dict[str, Any]]:
    """Wartende Aufträge, älteste zuerst (`rowid` als Tie-Breaker bei gleicher Zeit: Eintragsreihenfolge, FIFO)."""
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM module_bild3d_printprep WHERE state = 'queued' ORDER BY created_at, rowid",
        ).fetchall()
    return [dict(r) for r in rows]


def running() -> list[dict[str, Any]]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM module_bild3d_printprep WHERE state = 'running' ORDER BY created_at, rowid",
        ).fetchall()
    return [dict(r) for r in rows]


def cas(job_id: str, from_states: tuple[str, ...], **fields: Any) -> bool:
    """Felder setzen, aber nur wenn der Auftrag noch in einem der Zustände `from_states` ist. `True` = gesetzt."""
    bad = set(fields) - _SETTABLE
    if bad or not from_states:
        raise ValueError(f"nicht erlaubte Felder: {sorted(bad)}")
    cols = list(fields)
    sets = ", ".join(f"{c} = ?" for c in cols)
    marks = ",".join("?" * len(from_states))
    with db() as conn:
        result = conn.execute(
            f"UPDATE module_bild3d_printprep SET {sets} WHERE id = ? AND state IN ({marks})",
            (*(fields[c] for c in cols), job_id, *from_states),
        )
    return result.rowcount == 1
