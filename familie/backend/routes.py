from __future__ import annotations

from fastapi import APIRouter, Request, Response, status

from . import abo, calendars, events, events_query, ics_export, ics_import, persons
from .access import Principal
from .models import CalendarCreate, CalendarUpdate, EventIn, EventUpdate, OccurrenceUpdate, PersonCreate, PersonUpdate

router = APIRouter()


@router.get("/status")
def module_status(principal: Principal) -> dict:
    return {"module": "familie", "state": "active"}


@router.get("/me")
def whoami(principal: Principal) -> dict:
    """Verknüpfte Person des Nutzers; sonst `linked: false` mit dem Hinweis `nicht_verknuepft`."""
    return persons.me(principal)


@router.get("/persons")
def list_persons(principal: Principal) -> list[dict]:
    return persons.list_persons(principal)


@router.post("/persons", status_code=status.HTTP_201_CREATED)
def create_person(body: PersonCreate, principal: Principal) -> dict:
    return persons.create_person(body, principal)


@router.put("/persons/{person_id}")
def update_person(person_id: int, body: PersonUpdate, principal: Principal) -> dict:
    return persons.update_person(person_id, body, principal)


@router.delete("/persons/{person_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_person(person_id: int, principal: Principal) -> Response:
    persons.delete_person(person_id, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/calendars")
def list_calendars(principal: Principal) -> list[dict]:
    return calendars.list_calendars(principal)


@router.post("/calendars", status_code=status.HTTP_201_CREATED)
def create_calendar(body: CalendarCreate, principal: Principal) -> dict:
    return calendars.create_calendar(body, principal)


@router.put("/calendars/{calendar_id}")
def update_calendar(calendar_id: int, body: CalendarUpdate, principal: Principal) -> dict:
    return calendars.update_calendar(calendar_id, body, principal)


@router.delete("/calendars/{calendar_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_calendar(calendar_id: int, principal: Principal) -> Response:
    calendars.delete_calendar(calendar_id, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/events")
def list_events(principal: Principal, von: str, bis: str, calendar_id: int | None = None,
                person_id: int | None = None) -> dict:
    """Termine im Zeitraum [von, bis) – Datum oder Wandzeit der Familie; Serien sind aufgelöst."""
    return events_query.list_events(principal, von, bis, calendar_id, person_id)


@router.post("/events", status_code=status.HTTP_201_CREATED)
def create_event(body: EventIn, principal: Principal) -> dict:
    return events.create_event(body, principal)


@router.get("/events/{event_id}")
def get_event(event_id: int, principal: Principal) -> dict:
    return events.get_event(event_id, principal)


@router.put("/events/{event_id}")
def update_event(event_id: int, body: EventUpdate, principal: Principal) -> dict:
    return events.update_event(event_id, body, principal)


@router.delete("/events/{event_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_event(event_id: int, principal: Principal) -> Response:
    events.delete_event(event_id, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/events/{event_id}/occurrences/{key}")
def move_occurrence(event_id: int, key: str, body: OccurrenceUpdate, principal: Principal) -> dict:
    """Ein Vorkommen einer Serie verschieben/ändern; `key` ist `occurrence_key` aus der Liste."""
    return events.move_occurrence(event_id, key, body, principal)


@router.post("/events/{event_id}/occurrences/{key}/cancel")
def cancel_occurrence(event_id: int, key: str, principal: Principal) -> dict:
    return events.cancel_occurrence(event_id, key, principal)


@router.delete("/events/{event_id}/occurrences/{key}", status_code=status.HTTP_204_NO_CONTENT)
def restore_occurrence(event_id: int, key: str, principal: Principal) -> Response:
    """Absage/Verschiebung eines Vorkommens zurücknehmen."""
    events.restore_occurrence(event_id, key, principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/export.ics")
def export_ics(principal: Principal, calendar_id: int | None = None) -> Response:
    """Termine als .ics-Datei (Apple/Google-Import): ein Kalender oder alle; nur was der Nutzer sehen darf."""
    return ics_export.export_ics(principal, calendar_id)


@router.post("/calendars/{calendar_id}/import")
async def import_ics(calendar_id: int, principal: Principal, request: Request) -> dict:
    """.ics-Datei (höchstens 5 MB) in einen lokalen Kalender einlesen; zweiter Import aktualisiert statt zu verdoppeln.

    Bewusst ohne `File(...)`: FastAPI würde den ganzen Multipart-Body vor dem Handler puffern. Erst die Größe aus
    `Content-Length` prüfen, dann lesen (Security-Review 5720e333).
    """
    ics_import.precheck(calendar_id, principal)          # Rechte vor dem Auslesen des Formulars
    file = await ics_import.upload_from(request)
    try:
        return await ics_import.import_ics(calendar_id, file, principal)
    finally:
        await file.close()


@router.post("/calendars/{calendar_id}/refresh")
async def refresh_subscription(calendar_id: int, principal: Principal) -> dict:
    """Abo-Kalender jetzt abholen (nur Admins). Fehler stehen als fester Code in `error` und am Kalender."""
    return await abo.refresh_route(calendar_id, principal)
