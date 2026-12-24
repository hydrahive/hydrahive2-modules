"""Song-Format v2, Teil Mischpult: die Summe und die Mix-Stände (SPEC-STUDIO.md §4, §6.8).

    Stand  {"id": "m1", "name": "Laut", "created_at": "2026-12-24T08:00:00Z", "tracks": {"t1": {"gain_db": -6}, "t2": {}},
            "groups": {}, "master": {"gain_db": 0, "loudness_lufs": -14}, "returns": {...}}

Ein Stand hält fest, was das Mischpult einstellt, je Spur und Gruppe unter ihrer ID. Was in Grundstellung steht, fehlt, der
Eintrag selbst bleibt: ``{}`` heißt „alles auf Grundstellung“. Einträge dürfen ins Leere zeigen. Form und Grenzen kommen von
den Feldern der Gruppe, der Summe und der ``returns`` selbst. Im Browser: ``frontend/edit/mixModel.ts``.
"""
from __future__ import annotations

from collections.abc import Iterator
from typing import Annotated, Any

from pydantic import BaseModel, ConfigDict, Field, SerializerFunctionWrapHandler, create_model, model_serializer

from .song_model_automation import GAIN_DB, MasterCurves
from .song_model_base import FastDict
from .song_model_dynamics import Limiter
from .song_model_fx import Returns
from .song_model_midi import Id, TrackGroup

MAX_MIXES = 32
MAX_MIX_POINTS = 100_000           # Automations-Punkte aller Stände zusammen
CREATED_AT = r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?Z$"
NOT_MIXED = ("id", "name", "color")           # was an einer Gruppe nicht zum Mischpult gehört


class Master(BaseModel):
    model_config = ConfigDict(extra="ignore")
    gain_db: float = Field(default=0.0, ge=GAIN_DB[0], le=GAIN_DB[1])
    loudness_lufs: float = Field(default=-14.0, ge=-40, le=0)
    limiter: Limiter = Field(default_factory=Limiter)
    automation: MasterCurves = Field(default_factory=list)

    @model_serializer(mode="wrap")
    def _only_if_set(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        out = handler(self)
        for field in ("limiter", "automation"):
            if not out.get(field):
                out.pop(field, None)
        return out


class _OnlySet(BaseModel):
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)

    @model_serializer(mode="wrap")
    def _without_defaults(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """Alle Grundstellungen eines Kanalzugs sind 0, aus oder leer."""
        return {name: value for name, value in handler(self).items() if value}


# Ein neues Feld an der Gruppe gehört damit von selbst zum Stand.
ChannelMix = create_model("ChannelMix", __base__=_OnlySet, **{
    name: (field.annotation, field) for name, field in TrackGroup.model_fields.items() if name not in NOT_MIXED})


class Mix(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: Id
    name: str = Field(default="", max_length=120)
    created_at: Annotated[str, Field(pattern=CREATED_AT)]
    tracks: FastDict[Id, ChannelMix]
    groups: FastDict[Id, ChannelMix]
    master: Master
    returns: Returns = Field(default_factory=Returns)

    @model_serializer(mode="wrap")
    def _without_empty(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        out = handler(self)
        if not out.get("returns"):
            out.pop("returns", None)
        return out


def mixed_channels(mixes: Any) -> Iterator[Any]:
    """Alle Kanalzüge und Summen der Stände, zum Zählen vor der Prüfung. Falsche Formen meldet danach die Feldprüfung."""
    for mix in mixes if isinstance(mixes, list) else ():
        if isinstance(mix, dict):
            for part in (mix.get("tracks"), mix.get("groups")):
                yield from part.values() if isinstance(part, dict) else ()
            yield mix.get("master")
