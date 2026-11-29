from __future__ import annotations

import re
from typing import Optional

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
    name: str = Field(min_length=1, max_length=80)
    color: str = "#69d7ff"
    sichtbar: bool = True

    _c = field_validator("color")(_color)


class CalendarUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    color: Optional[str] = None
    sichtbar: Optional[bool] = None

    @field_validator("color")
    @classmethod
    def _c(cls, value: Optional[str]) -> Optional[str]:
        return None if value is None else _color(value)
