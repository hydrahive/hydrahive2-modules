from __future__ import annotations

import sqlite3

from fastapi import status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.api.middleware.users import get_by_id
from hydrahive.db.connection import db

from .access import NOT_LINKED, linked_person, require_admin, require_member_or_admin
from .models import PersonCreate, PersonUpdate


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
    if row is None:
        return {"linked": False, "hinweis": NOT_LINKED, "person": None, "is_admin": principal.role == "admin"}
    return {"linked": True, "hinweis": None, "person": _out(row), "is_admin": principal.role == "admin"}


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


def _hand_over_private(conn: sqlite3.Connection, person_id: int, user_id: str | None) -> None:
    """Konto wird getrennt oder Person gelöscht: private Termine dieses Kontos verwaisen sonst – niemand sähe sie
    mehr, auch kein Admin (Security-Review 503d0981). Sie werden zu „Nur Beteiligte“ mit dieser Person; beim
    Löschen der Person zu „Alle“, damit die Familie sie findet und aufräumen kann. Nichts geht verloren."""
    if not user_id:
        return
    ids = [r["id"] for r in conn.execute(
        "SELECT id FROM module_familie_events WHERE created_by_user_id = ? AND visibility = 'private'", (user_id,))]
    for event_id in ids:
        if person_id is None:
            conn.execute("UPDATE module_familie_events SET visibility = 'all' WHERE id = ?", (event_id,))
        else:
            conn.execute("UPDATE module_familie_events SET visibility = 'participants' WHERE id = ?", (event_id,))
            conn.execute("INSERT OR IGNORE INTO module_familie_event_persons(event_id, person_id) VALUES(?, ?)",
                         (event_id, person_id))


def update_person(person_id: int, body: PersonUpdate, principal: AuthPrincipal) -> dict:
    require_admin(principal)
    with db(immediate=True) as conn:
        row = conn.execute("SELECT * FROM module_familie_persons WHERE id = ?", (person_id,)).fetchone()
        if row is None:
            raise coded(status.HTTP_404_NOT_FOUND, "person_not_found")
        user_id = row["user_id"]
        if body.unlink:
            _hand_over_private(conn, person_id, row["user_id"])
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
        row = conn.execute("SELECT user_id FROM module_familie_persons WHERE id = ?", (person_id,)).fetchone()
        if row is not None:
            _hand_over_private(conn, None, row["user_id"])
        cur = conn.execute("DELETE FROM module_familie_persons WHERE id = ?", (person_id,))
        if cur.rowcount == 0:
            raise coded(status.HTTP_404_NOT_FOUND, "person_not_found")
