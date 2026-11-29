"""Gemeinsames für die Agenten-Werkzeuge der Familie.

`ToolContext.user_id` ist der BENUTZERNAME. Er wird über `get_by_username` in die feste Nutzer-ID umgerechnet; danach
laufen dieselben Funktionen wie für die Oberfläche (`events_query.list_events`, `events.create_event`): Mitgliedschaft
(`access.require_member`), Sichtbarkeit (`visible_sql`), Kalender- und Personenprüfung. Es gibt keinen zweiten Weg am
Sichtbarkeitsfilter vorbei. Ein Nutzer ohne Verknüpfung zu einer Person sieht und legt nichts an.

Vault: Familie hat `"vault": true`. Gesperrt wird nicht hier, sondern zentral im Kern (`runner/dispatcher.py` →
`vault/agent_gate.py`) für alle Werkzeuge, die im Manifest unter `sensitive_tools` stehen – bei gesperrtem Vault und
bei Läufen aus Kommunikationskanälen. Die Werkzeuge selbst enthalten dafür keinen Code.
"""
from __future__ import annotations

from datetime import date

from fastapi import HTTPException
from hydrahive.api.middleware.auth import AuthPrincipal
from hydrahive.api.middleware.users import get_by_username
from hydrahive.tools.base import ToolContext

NOT_LINKED_TEXT = ("Dieser Benutzer ist keiner Person der Familie zugeordnet. Bitte einen Admin bitten, "
                   "ihn zur Familie hinzuzufügen.")

_MESSAGES = {
    "nicht_verknuepft": NOT_LINKED_TEXT,
    "calendar_not_found": "Diesen Kalender gibt es nicht.",
    "calendar_read_only": "Dieser Kalender ist ein Abo (nur lesend). Bitte einen lokalen Kalender wählen.",
    "subscription_read_only": "Dieser Kalender ist ein Abo (nur lesend). Bitte einen lokalen Kalender wählen.",
    "person_not_found": "Eine der Personen gibt es nicht.",
    "date_invalid": "Datum oder Uhrzeit nicht lesbar. Format: JJJJ-MM-TT bzw. JJJJ-MM-TT HH:MM.",
    "range_invalid": "Der Zeitraum ist ungültig (bis darf nicht vor von liegen).",
    "range_too_large": "Der Zeitraum ist zu groß (höchstens etwa zwei Jahre).",
    "end_before_start": "Das Ende liegt vor dem Beginn.",
    "time_required": "Beginn und Ende sind nötig.",
    "tzid_invalid": "Zeitzone unbekannt.",
}


def principal_for(ctx: ToolContext) -> AuthPrincipal | None:
    """Fester Nutzer zum Sitzungsbesitzer (Benutzername), oder None bei unbekanntem Konto."""
    username = (ctx.user_id or "").strip()
    user = get_by_username(username) if username else None
    if not user:
        return None
    return AuthPrincipal(user_id=user["user_id"], username=user["username"], role=user["role"])


def message_for(exc: HTTPException) -> str:
    detail = exc.detail
    code = detail.get("code") if isinstance(detail, dict) else str(detail)
    return _MESSAGES.get(code, f"Nicht möglich ({code}).")


def parse_day(value: object) -> date | None:
    if not isinstance(value, str):
        return None
    try:
        return date.fromisoformat(value.strip())
    except ValueError:
        return None
