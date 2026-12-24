"""Regeln des Logical-Editors: „wenn … dann …“ als reine Daten, hier wird nichts gerechnet.

Gegenstück im Browser: frontend/edit/logicalRule.ts. tests/logical_rules.json prüft beide.
"""
from __future__ import annotations

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .song_model_base import MAX_TICK, FastList

MAX_RULES = 200
MAX_RULES_BYTES = 524_288
MAX_RULE_NAME = 80
MAX_GROUPS = 8
MAX_CONDITIONS = 12          # je Gruppe
MAX_ACTIONS = 8

RuleField = Literal["pitch", "controller", "value", "length", "p", "r", "s"]
ActionField = Literal["tick", "pitch", "controller", "value", "length", "p", "r", "s"]
Match = Literal["all", "any"]
# Ganze Zahlen bleiben ganze Zahlen, sonst wüchse die Datei gegenüber der Anfrage („1“ → „1.0“).
Number = (Annotated[int, Field(strict=True, ge=-MAX_TICK, le=MAX_TICK)]
          | Annotated[float, Field(strict=True, ge=-MAX_TICK, le=MAX_TICK, allow_inf_nan=False)])
Percent = (Annotated[int, Field(strict=True, ge=0, le=100)]
           | Annotated[float, Field(strict=True, ge=0, le=100, allow_inf_nan=False)])
Tolerance = Annotated[int, Field(ge=0, le=960)]
Step = Annotated[int, Field(ge=1, le=7680)]
Nth = Annotated[int, Field(ge=1, le=1000)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class _Condition(_Strict):
    negate: bool = False


class KindTest(_Condition):
    test: Literal["kind"]
    kind: Literal["note", "cc", "bend", "pressure", "program"]


class RangeTest(_Condition):
    test: Literal["range"]
    field: RuleField
    min: Number | None
    max: Number | None


class ToneTest(_Condition):
    test: Literal["tone"]
    tone: Annotated[int, Field(ge=0, le=11)]


class BeatTest(_Condition):
    test: Literal["beat"]
    beat: Annotated[int, Field(ge=1, le=99)]
    tolerance: Tolerance | None


class GridTest(_Condition):
    test: Literal["grid"]
    step: Step
    tolerance: Tolerance


class BlockTest(_Condition):
    test: Literal["block"]
    min: Percent
    max: Percent


class ChordTest(_Condition):
    test: Literal["chord"]
    role: Literal["any", "top", "bottom"]


class EdgeTest(_Condition):
    test: Literal["edge"]
    edge: Literal["first", "last"]


class EveryTest(_Condition):
    test: Literal["every"]
    n: Nth
    offset: Nth


Condition = Annotated[KindTest | RangeTest | ToneTest | BeatTest | GridTest | BlockTest | ChordTest | EdgeTest | EveryTest,
                      Field(discriminator="test")]


class Plain(_Strict):
    do: Literal["delete", "select", "legato"]


class Change(_Strict):
    do: Literal["set", "add", "multiply"]
    field: ActionField
    value: Number


class Random(_Strict):
    do: Literal["random"]
    field: ActionField
    min: Number
    max: Number
    relative: bool
    seed: Annotated[int, Field(ge=0, le=2**31 - 1)]


class Ramp(_Strict):
    do: Literal["ramp"]
    field: ActionField
    start: Number
    end: Number


class Quantize(_Strict):
    do: Literal["quantize"]
    step: Step


class Copy(_Strict):
    do: Literal["copy"]
    ticks: Annotated[int, Field(ge=-MAX_TICK, le=MAX_TICK)]
    pitch: Annotated[int, Field(ge=-127, le=127)]


Action = Annotated[Plain | Change | Random | Ramp | Quantize | Copy, Field(discriminator="do")]


class Group(_Strict):
    match: Match
    conditions: Annotated[FastList[Condition], Field(max_length=MAX_CONDITIONS)]


class Rule(_Strict):
    id: Annotated[str, Field(pattern=r"^[a-f0-9]{32}$")]
    name: Annotated[str, Field(max_length=MAX_RULE_NAME)]
    match: Match
    groups: Annotated[FastList[Group], Field(max_length=MAX_GROUPS)]
    actions: Annotated[FastList[Action], Field(min_length=1, max_length=MAX_ACTIONS)]

    @field_validator("name")
    @classmethod
    def _named(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("Eine Regel braucht einen Namen")
        return v


class RuleSet(_Strict):
    rules: Annotated[FastList[Rule], Field(max_length=MAX_RULES)]

    @field_validator("rules")
    @classmethod
    def _once(cls, v: list[Rule]) -> list[Rule]:
        if len({r.id for r in v}) != len(v):
            raise ValueError("Eine Regel kommt doppelt vor")
        return v


class RulesIn(RuleSet):
    expected_version: Annotated[int, Field(ge=0)]


class RulesFile(RuleSet):
    version: Annotated[int, Field(ge=1)]
