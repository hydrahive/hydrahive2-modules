from __future__ import annotations

from fastapi import APIRouter, Response, status

from . import calendars, persons
from .access import Principal
from .models import CalendarCreate, CalendarUpdate, PersonCreate, PersonUpdate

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
