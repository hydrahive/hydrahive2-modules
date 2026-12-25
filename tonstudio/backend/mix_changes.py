"""Vorgeschlagene Regler des Mischpults: je Ziel (Spur, Gruppe oder Summe) nur die geänderten, mit dem Wert vorher und nachher.

    {"kind": "track", "id": "t1", "values": {"gain_db": {"before": 0.0, "after": -6.0}, "mute": {"before": false, "after": true}}}

Die Regler heißen wie in der Automation (song_model_automation.py), dazu ``mute``. Effekte, Solo, Automation, Zielpegel und Limiter
gehören nicht dazu. Im Browser: ``frontend/edit/mixProposal.ts``. Ob beide Seiten gleich runden, prüfen sie mit ``tests/mix_rounding.json``.
"""
from __future__ import annotations

import math
from typing import Annotated, Literal, TypeAlias

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StrictBool, model_validator

from .song_model import MAX_GROUPS, MAX_TRACKS
from .song_model_automation import PARAMS
from .song_model_fx import SEND_NAMES
from .song_model_midi import Id

Value: TypeAlias = bool | float
# Regler mit Zahlen → Nachkommastellen, auf die das Mischpult rundet (trackEdits.ts, groups.ts und effects.ts im Browser)
DIGITS = {"gain_db": 1, "pan": 2, **{f"sends.{name}": 3 for name in SEND_NAMES}}
CONTROLS = (*DIGITS, "mute")
MASTER_CONTROLS = ("gain_db",)
MAX_CHANGES = MAX_TRACKS + MAX_GROUPS + 1          # jede Spur, jede Gruppe und die Summe


def fits(control: str, value: object) -> bool:
    """Richtige Art und innerhalb der Grenzen. NaN fällt bei jedem Vergleich durch."""
    if control == "mute" or isinstance(value, bool):
        return control == "mute" and isinstance(value, bool)
    low, high = PARAMS[control]
    return isinstance(value, (int, float)) and low <= value <= high


def rounded(control: str, value: Value) -> Value:
    """So, wie das Mischpult ihn ablegt. Sonst stünde nach dem Übernehmen etwas anderes da als im Vorschlag. Halbe gehen wie bei
    ``Math.round`` im Browser immer nach oben, ``round`` in Python nähme die gerade Ziffer."""
    if control == "mute":
        return value
    steps = 10 ** DIGITS[control]
    return math.floor(value * steps + 0.5) / steps + 0.0          # nie −0


def value_now(item: dict, control: str) -> Value:
    """Stellung des Reglers im Song. In Grundstellung fehlen manche Felder."""
    if control == "mute":
        return item["mute"]
    area, _, name = control.rpartition(".")
    return float(((item.get(area) or {}) if area else item).get(name) or 0.0)


_Number = StrictBool | Annotated[float, Field(strict=True, allow_inf_nan=False)]


class ValueChange(BaseModel):
    model_config = ConfigDict(extra="ignore")
    before: _Number
    after: _Number


class MixChange(BaseModel):
    """``id`` fehlt nur bei der Summe."""
    model_config = ConfigDict(extra="ignore")
    kind: Literal["track", "group", "master"]
    id: Id | None = None
    values: dict[str, ValueChange] = Field(min_length=1, max_length=len(CONTROLS))

    @model_validator(mode="after")
    def _fits(self) -> "MixChange":
        if (self.id is None) != (self.kind == "master"):
            raise ValueError("Spur und Gruppe brauchen eine ID, die Summe hat keine")
        for control, change in self.values.items():
            if control not in (MASTER_CONTROLS if self.kind == "master" else CONTROLS):
                raise ValueError("nennt einen Regler, den es an diesem Ziel nicht gibt")
            if not (fits(control, change.before) and fits(control, change.after)):
                raise ValueError(f"{control}: Der Wert passt nicht zu diesem Regler")
            change.after = rounded(control, change.after)
            if change.after == change.before:
                raise ValueError(f"{control}: Der Wert ändert sich nicht")
        return self


def _one_each(changes: list[MixChange]) -> list[MixChange]:
    if len({(c.kind, c.id) for c in changes}) < len(changes):
        raise ValueError("nennt dasselbe Ziel zweimal")
    return changes


MixChanges = Annotated[list[MixChange], Field(min_length=1, max_length=MAX_CHANGES), AfterValidator(_one_each)]
