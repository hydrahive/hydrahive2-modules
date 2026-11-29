from __future__ import annotations

import sqlite3

from fastapi import status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.api.middleware.users import get_by_id
from hydrahive.db.connection import db

from .access import NOT_LINKED, linked_person, require_admin, require_member_or_admin
from .models import PersonCreate, PersonUpdate
from .timeutil import family_tzid


def _out(row: sqlite3.Row) -> dict:
    user = get_by_id(row["user_id"]) if row["user_id"] else None
    return {
        "id": row["id"], "name": row["name"], "color": row["color"], "sort": row["sort"],
        "user_id": row["user_id"], "username": user["username"] if user else None,
        "linked": row["user_id"] is not None,
    }


def _check_user(conn: sqlite3.Connection, user_id: str, own_id: int | None = None) -> None:
    if get_by_id(user_id) is None:
        raise coded(status.HTTP_400_BAD_REQUEST, "user_not_found")
    taken = conn.execute("SELECT id FROM module_familie_persons WHERE user_id = ?", (user_id,)).fetchone()
    if taken is not None and taken["id"] != own_id:
        raise coded(status.HTTP_409_CONFLICT, "user_already_linked")


def me(principal: AuthPrincipal) -> dict:
    with db() as conn:
        row = linked_person(conn, principal)
        tz = family_tzid(conn)          # „heute“ und die Jetzt-Linie rechnet die Oberfläche in dieser Zone (Review 7712a7bf)
    if row is None:
        return {"linked": False, "hinweis": NOT_LINKED, "person": None, "is_admin": principal.role == "admin", "timezone": tz}
    return {"linked": True, "hinweis": None, "person": _out(row), "is_admin": principal.role == "admin", "timezone": tz}


def list_persons(principal: AuthPrincipal) -> list[dict]:
    with db() as conn:
        require_member_or_admin(conn, principal)
        rows = conn.execute("SELECT * FROM module_familie_persons ORDER BY sort, name, id").fetchall()
    return [_out(r) for r in rows]


def create_person(body: PersonCreate, principal: AuthPrincipal) -> dict:
    require_admin(principal)
    with db(immediate=True) as conn:
        if body.user_id:
            _check_user(conn, body.user_id)
        cur = conn.execute(
            "INSERT INTO module_familie_persons(name,color,user_id,sort) VALUES(?,?,?,?)",
            (body.name, body.color, body.user_id or None, body.sort),
        )
        row = conn.execute("SELECT * FROM module_familie_persons WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _out(row)


def update_person(person_id: int, body: PersonUpdate, principal: AuthPrincipal) -> dict:
    require_admin(principal)
    with db(immediate=True) as conn:
        row = conn.execute("SELECT * FROM module_familie_persons WHERE id = ?", (person_id,)).fetchone()
        if row is None:
            raise coded(status.HTTP_404_NOT_FOUND, "person_not_found")
        user_id = row["user_id"]
        if body.unlink:
            # Private Termine hängen am Konto (created_by_user_id), nicht an der Person: sie bleiben privat und
            # erscheinen wieder, sobald das Konto erneut verknüpft ist. Nie öffnen, nie löschen (Review bf630da8).
            user_id = None
        elif body.user_id:
            _check_user(conn, body.user_id, own_id=person_id)
            user_id = body.user_id
        conn.execute(
            "UPDATE module_familie_persons SET name=?, color=?, user_id=?, sort=?, "
            "updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",
            (body.name.strip() if body.name else row["name"], body.color or row["color"], user_id,
             row["sort"] if body.sort is None else body.sort, person_id),
        )
        row = conn.execute("SELECT * FROM module_familie_persons WHERE id = ?", (person_id,)).fetchone()
    return _out(row)


def delete_person(person_id: int, principal: AuthPrincipal) -> None:
    require_admin(principal)
    with db(immediate=True) as conn:
        # Private Termine des Kontos bleiben unverändert privat (siehe update_person) – kein Öffnen, kein Löschen.
        cur = conn.execute("DELETE FROM module_familie_persons WHERE id = ?", (person_id,))
        if cur.rowcount == 0:
            raise coded(status.HTTP_404_NOT_FOUND, "person_not_found")
