"""Song-Format v2, Teil Dynamik: Seitenkette je Spur und Gruppe, Limiter der Summe (SPEC-STUDIO.md §4, §6.8).

In Grundstellung fehlen die Felder. Grenzen und Grundwerte stehen gleich in ``frontend/edit/dynamicsModel.ts``,
tests/test_dynamics.py vergleicht beide.
"""
from __future__ import annotations

from typing import Annotated, Any

from pydantic import Field, SerializerFunctionWrapHandler, StrictBool, StrictInt, model_serializer

from .song_model_fx import _Settings, _value


class _Whole(_Settings):
    @model_serializer(mode="wrap")
    def _empty_by_default(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """In Grundstellung ``{}``, dann lässt der Besitzer das Feld weg."""
        return {} if self == type(self)() else handler(self)


class Sidechain(_Whole):
    """Die Spur weicht aus, wenn ``source`` spielt. ``source`` darf ins Leere zeigen (gelöschte Spur), dann ruht sie.
    ``pitch`` ist die Tonhöhe im Pattern, ``None``: jede Note."""
    on: StrictBool = False
    source: Annotated[str, Field(min_length=1, max_length=64)] | None = None
    pitch: Annotated[StrictInt, Field(ge=0, le=127)] | None = None
    amount_db: float = _value(0, 48, 12)
    attack_ms: float = _value(1, 100, 5)
    release_ms: float = _value(10, 2_000, 200)


class Limiter(_Whole):
    on: StrictBool = False
    ceiling_db: float = _value(-24, 0, -1)
    release_ms: float = _value(10, 1_000, 100)
