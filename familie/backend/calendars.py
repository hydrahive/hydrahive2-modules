from __future__ import annotations

import sqlite3

from fastapi import status
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.errors import coded
from hydrahive.db.connection import db

from .abo_url import normalize_url
from .access import require_admin, require_member_or_admin
from .models import CalendarCreate, CalendarUpdate


def _out(row: sqlite3.Row, principal: AuthPrincipal) -> dict:
    """Die Abo-Adresse ist bei Google/Apple ein Geheimnis (Token im Pfad): nur Admins sehen sie
    (Security-Review d09d1415). Andere erfahren nur, dass es ein Abo ist."""
    return {
        "id": row["id"], "name": row["name"], "color": row["color"], "sichtbar": bool(row["sichtbar"]),
        "kind": row["kind"], "url": row["url"] if principal.role == "admin" else None,
        "last_fetch": row["last_fetch"], "last_error": row["last_error"],
    }


def list_calendars(principal: AuthPrincipal) -> list[dict]:
    with db() as conn:
        require_member_or_admin(conn, principal)
        rows = conn.execute("SELECT * FROM module_familie_calendars ORDER BY name, id").fetchall()
    return [_out(r, principal) for r in rows]


def create_calendar(body: CalendarCreate, principal: AuthPrincipal) -> dict:
    if body.kind == "subscription":
        require_admin(principal)                      # Abos holen Daten aus dem Netz: nur Admins
        url = normalize_url(body.url or "")           # webcal→https, nur https, SSRF-Prüfung BEIM SPEICHERN
    elif body.url:
        raise coded(status.HTTP_400_BAD_REQUEST, "url_not_allowed")
    else:
        url = None
    with db(immediate=True) as conn:
        require_member_or_admin(conn, principal)
        cur = conn.execute(
            "INSERT INTO module_familie_calendars(name,color,sichtbar,kind,url) VALUES(?,?,?,?,?)",
            (body.name.strip(), body.color, int(body.sichtbar), body.kind, url),
        )
        row = conn.execute("SELECT * FROM module_familie_calendars WHERE id = ?", (cur.lastrowid,)).fetchone()
    return _out(row, principal)


def update_calendar(calendar_id: int, body: CalendarUpdate, principal: AuthPrincipal) -> dict:
    url = None
    if body.url is not None:
        require_admin(principal)
        url = normalize_url(body.url)
    with db(immediate=True) as conn:
        require_member_or_admin(conn, principal)
        row = conn.execute("SELECT * FROM module_familie_calendars WHERE id = ?", (calendar_id,)).fetchone()
        if row is None:
            raise coded(status.HTTP_404_NOT_FOUND, "calendar_not_found")
        if url is not None and row["kind"] != "subscription":
            raise coded(status.HTTP_400_BAD_REQUEST, "url_not_allowed")
        conn.execute(
            "UPDATE module_familie_calendars SET name=?, color=?, sichtbar=?, url=?, last_error=? WHERE id=?",
            (body.name.strip() if body.name else row["name"], body.color or row["color"],
             row["sichtbar"] if body.sichtbar is None else int(body.sichtbar), url or row["url"],
             None if url else row["last_error"], calendar_id),
        )
        row = conn.execute("SELECT * FROM module_familie_calendars WHERE id = ?", (calendar_id,)).fetchone()
    return _out(row, principal)


def delete_calendar(calendar_id: int, principal: AuthPrincipal) -> None:
    with db(immediate=True) as conn:
        require_member_or_admin(conn, principal)
        kind = conn.execute("SELECT kind FROM module_familie_calendars WHERE id = ?", (calendar_id,)).fetchone()
        if kind is not None and kind["kind"] == "subscription":
            require_admin(principal)                  # Abo-Termine gehören der Familie, nicht einem Einzelnen
            if conn.execute("DELETE FROM module_familie_calendars WHERE id = ?", (calendar_id,)).rowcount:
                return
        # Löschen kaskadiert auf die Termine. Fremde Termine (auch private, die der Löschende nie sehen durfte)
        # dürfen dabei nicht verschwinden (Review bf630da8): dann 409, erst die Besitzer räumen auf.
        foreign = conn.execute(
            "SELECT COUNT(*) FROM module_familie_events WHERE calendar_id = ? AND created_by_user_id != ?",
            (calendar_id, principal.user_id)).fetchone()[0]
        if foreign:
            raise coded(status.HTTP_409_CONFLICT, "calendar_has_foreign_events")
        cur = conn.execute("DELETE FROM module_familie_calendars WHERE id = ?", (calendar_id,))
        if cur.rowcount == 0:
            raise coded(status.HTTP_404_NOT_FOUND, "calendar_not_found")
