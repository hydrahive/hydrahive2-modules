"""Persistenz der Aufträge (Tabelle `module_bild3d_jobs`). Alle Abfragen sind parametrisiert.

Zustandswechsel laufen immer als „Vergleichen und Setzen“ (`cas`): `UPDATE … WHERE id = ? AND state IN (…)`. So kann ein
Abbruch nie von einem späteren Fortschritt überschrieben werden und zwei Läufe können denselben Auftrag nicht doppelt starten.
"""
from __future__ import annotations

import uuid
from typing import Any

from hydrahive.db.connection import db

from . import clock

ACTIVE = ("queued", "running", "post")
FINAL = ("done", "failed", "cancelled")
_SETTABLE = frozenset({
    "state", "backend", "backend_ref", "progress", "poll_failures", "error_code", "error_text", "result_glb",
    "result_json", "started_at", "finished_at",
})


def create(*, user_id: str, username: str, workspace: str, backend: str, image: str, views_json: str, prompt: str,
           max_triangles: int, height_m: float, quality: str, name: str, timeout_s: int) -> str:
    job_id = str(uuid.uuid4())
    now = clock.now()
    with db() as conn:
        conn.execute(
            "INSERT INTO module_bild3d_jobs (id, user_id, username, workspace, state, backend, image, views, prompt, "
            "max_triangles, height_m, quality, name, timeout_s, created_at, updated_at) "
            "VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (job_id, user_id, username, workspace, backend, image, views_json, prompt, max_triangles, height_m, quality,
             name, timeout_s, now, now),
        )
    return job_id


def get(job_id: str) -> dict[str, Any] | None:
    with db() as conn:
        row = conn.execute("SELECT * FROM module_bild3d_jobs WHERE id = ?", (job_id,)).fetchone()
    return dict(row) if row else None


def get_owned(user_id: str, workspace: str, job_id: str) -> dict[str, Any] | None:
    """Nur wenn Nutzer UND Workspace passen; sonst `None` (kein Hinweis, ob es den Auftrag gibt)."""
    with db() as conn:
        row = conn.execute(
            "SELECT * FROM module_bild3d_jobs WHERE id = ? AND user_id = ? AND workspace = ?", (job_id, user_id, workspace),
        ).fetchone()
    return dict(row) if row else None


def list_owned(user_id: str, workspace: str, limit: int = 20) -> list[dict[str, Any]]:
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM module_bild3d_jobs WHERE user_id = ? AND workspace = ? ORDER BY created_at DESC, id LIMIT ?",
            (user_id, workspace, limit),
        ).fetchall()
    return [dict(r) for r in rows]


def active() -> list[dict[str, Any]]:
    marks = ",".join("?" * len(ACTIVE))
    with db() as conn:
        rows = conn.execute(
            f"SELECT * FROM module_bild3d_jobs WHERE state IN ({marks}) ORDER BY created_at, rowid", ACTIVE,  # rowid = Eintragsreihenfolge bei gleicher Zeit (FIFO)
        ).fetchall()
    return [dict(r) for r in rows]


def cancelled_pending() -> list[dict[str, Any]]:
    """Abgebrochene Aufträge, deren Backend noch nicht benachrichtigt wurde (`backend_ref` gesetzt)."""
    with db() as conn:
        rows = conn.execute(
            "SELECT * FROM module_bild3d_jobs WHERE state = 'cancelled' AND backend_ref IS NOT NULL AND backend_ref != '' "
            "ORDER BY updated_at, id",
        ).fetchall()
    return [dict(r) for r in rows]


def count_active_for(user_id: str) -> int:
    marks = ",".join("?" * len(ACTIVE))
    with db() as conn:
        return int(conn.execute(
            f"SELECT COUNT(*) FROM module_bild3d_jobs WHERE user_id = ? AND state IN ({marks})", (user_id, *ACTIVE),
        ).fetchone()[0])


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
            f"UPDATE module_bild3d_jobs SET {sets}, updated_at = ? WHERE id = ? AND state IN ({marks})",
            (*(fields[c] for c in cols), clock.now(), job_id, *from_states),
        )
    return result.rowcount == 1
