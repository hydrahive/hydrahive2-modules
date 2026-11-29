from __future__ import annotations

import re
from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator

_COLOR = re.compile(r"^#[0-9a-fA-F]{6}$")


def _color(value: str) -> str:
    if not _COLOR.match(value):
        raise ValueError("Farbe als #RRGGBB angeben")
    return value.lower()


class PersonCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    color: str = "#69d7ff"
    user_id: Optional[str] = Field(default=None, max_length=100)
    sort: int = 0

    _c = field_validator("color")(_color)

    @field_validator("name")
    @classmethod
    def _strip(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Name darf nicht leer sein")
        return value


class PersonUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    color: Optional[str] = None
    user_id: Optional[str] = Field(default=None, max_length=100)
    unlink: bool = False
    sort: Optional[int] = None

    @field_validator("color")
    @classmethod
    def _c(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _color(value)


class CalendarCreate(BaseModel):
    """Lokaler Kalender, oder `kind="subscription"` mit `url` (nur Admins): Abo einer iCal-Adresse, nur lesend."""

    name: str = Field(min_length=1, max_length=80)
    color: str = "#69d7ff"
    sichtbar: bool = True
    kind: Literal["local", "subscription"] = "local"
    url: Optional[str] = Field(default=None, max_length=2048)

    _c = field_validator("color")(_color)


class CalendarUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    color: Optional[str] = None
    sichtbar: Optional[bool] = None
    url: Optional[str] = Field(default=None, max_length=2048)       # nur Abo-Kalender, nur Admins

    @field_validator("color")
    @classmethod
    def _c(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _color(value)


Visibility = Literal["all", "participants", "private"]
_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_LOCAL = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$")


def _check_date(value: Optional[str]) -> Optional[str]:
    if value is not None and not _DATE.match(value):
        raise ValueError("Datum als JJJJ-MM-TT angeben")
    return value


def _check_local(value: Optional[str]) -> Optional[str]:
    if value is not None and not _LOCAL.match(value):
        raise ValueError("Zeit als JJJJ-MM-TTTHH:MM angeben")
    return value


def _check_color(value: Optional[str]) -> Optional[str]:
    return None if value is None else _color(value)


class EventIn(BaseModel):
    """Termin anlegen. Ganztägig: `start_date` und `end_date` (letzter Tag, einschließlich). Sonst: `start_local` und
    `end_local` als Wandzeit in `tzid` (Standard: Zeitzone der Familie), z. B. 2026-12-01T10:00."""

    calendar_id: int
    title: str = Field(min_length=1, max_length=200)
    all_day: bool = False
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    start_local: Optional[str] = None
    end_local: Optional[str] = None
    tzid: Optional[str] = Field(default=None, max_length=64)
    location: str = Field(default="", max_length=300)
    note: str = Field(default="", max_length=5000)
    color: Optional[str] = None
    visibility: Visibility = "all"
    person_ids: list[int] = Field(default_factory=list, max_length=50)
    rrule: Optional[str] = Field(default=None, max_length=200)

    _c = field_validator("color")(_check_color)
    _d = field_validator("start_date", "end_date")(_check_date)
    _l = field_validator("start_local", "end_local")(_check_local)

    @field_validator("title")
    @classmethod
    def _t(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Titel darf nicht leer sein")
        return value


class EventUpdate(BaseModel):
    """Termin ändern: nur mitgeschickte Felder. Zeit und Wiederholung bitte als Ganzes neu angeben."""

    calendar_id: Optional[int] = None
    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    all_day: Optional[bool] = None
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    start_local: Optional[str] = None
    end_local: Optional[str] = None
    tzid: Optional[str] = Field(default=None, max_length=64)
    location: Optional[str] = Field(default=None, max_length=300)
    note: Optional[str] = Field(default=None, max_length=5000)
    color: Optional[str] = None
    clear_color: bool = False
    visibility: Optional[Visibility] = None
    person_ids: Optional[list[int]] = Field(default=None, max_length=50)
    rrule: Optional[str] = Field(default=None, max_length=200)
    clear_rrule: bool = False

    _c = field_validator("color")(_check_color)
    _d = field_validator("start_date", "end_date")(_check_date)
    _l = field_validator("start_local", "end_local")(_check_local)


class OccurrenceUpdate(BaseModel):
    """Ein einzelnes Vorkommen einer Serie verschieben oder anders beschriften (Personen, Sichtbarkeit, Kalender
    und Wiederholung bleiben die der Serie)."""

    title: Optional[str] = Field(default=None, min_length=1, max_length=200)
    start_date: Optional[str] = None
    end_date: Optional[str] = None
    start_local: Optional[str] = None
    end_local: Optional[str] = None
    location: Optional[str] = Field(default=None, max_length=300)
    note: Optional[str] = Field(default=None, max_length=5000)
    color: Optional[str] = None

    _c = field_validator("color")(_check_color)
    _d = field_validator("start_date", "end_date")(_check_date)
    _l = field_validator("start_local", "end_local")(_check_local)
