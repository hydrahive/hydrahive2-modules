"""Format eines Vorschlags (``proposals/<id>.json`` im Song-Ordner). Noten und Klang prüfen die Modelle des Songs."""
from __future__ import annotations

import unicodedata
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from .song_model_base import MAX_TICK, Tick
from .song_model_midi import Id, Length, Midi7, Pattern

Kind = Literal["beat", "bass", "melody", "accompaniment"]
State = Literal["open", "accepted", "discarded"]
MAX_NOTES = 5_000          # je Vorschlag, ein Song fasst 100.000
MAX_TITLE = 120            # wie Pattern- und Spurnamen
MAX_REASON = 1_000

# Steuerzeichen, unsichtbare Zeichen und solche, die die Schreibrichtung umdrehen
_INVISIBLE = {"Cc", "Cf", "Co", "Cs", "Zl", "Zp"}
MAX_MARKS = 4          # Echte Schriften stapeln kaum mehr Zeichen auf einem Buchstaben. Hohe Stapel überdeckten die Zeilen daneben.


def one_line(text: str) -> str:
    out, marks = [], 0
    for c in text:
        category = unicodedata.category(c)
        marks = marks + 1 if category in ("Mn", "Me") else 0
        if marks <= MAX_MARKS:
            out.append(" " if category in _INVISIBLE else c)
    return " ".join("".join(out).split())


def _line(least: int, most: int):
    def check(text: str) -> str:
        text = one_line(text)
        if not least <= len(text) <= most:
            raise ValueError(f"muss {least} bis {most} Zeichen lang sein")
        return text
    return Annotated[str, AfterValidator(check)]


Title = _line(1, MAX_TITLE)
Reason = _line(0, MAX_REASON)
Label = _line(0, 200)


class NewTrack(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: Title
    program: Midi7 = 0
    drums: bool = False


class Target(BaseModel):
    """Vorhandene Spur oder neue. ``transpose`` und ``velocity_offset`` sind die Werte der Spur beim Ablegen: Sie sind aus den
    Noten herausgerechnet, damit alles so klingt wie gemeint. Steht die Spur inzwischen anders, lässt sich das ausgleichen."""
    model_config = ConfigDict(extra="ignore")
    track_id: Id | None = None
    new_track: NewTrack | None = None
    transpose: int = Field(default=0, ge=-127, le=127)
    velocity_offset: int = Field(default=0, ge=-127, le=127)

    @model_validator(mode="after")
    def _one_of_both(self) -> "Target":
        if (self.track_id is None) == (self.new_track is None):
            raise ValueError("braucht genau eine Spur: eine vorhandene oder eine neue")
        return self


class Origin(BaseModel):
    model_config = ConfigDict(extra="ignore")
    agent_id: Label = ""
    agent: Label = ""
    session_id: Label = ""
    user: Label = ""
    created_at: Label


class Proposal(BaseModel):
    """``length`` ist die Länge des Blocks. Ist er länger als das Pattern, wiederholt es sich."""
    model_config = ConfigDict(extra="ignore")
    id: Id
    state: State = "open"
    kind: Kind
    title: Title
    reason: Reason = ""
    target: Target
    tick_start: Tick
    length: Length
    pattern: Pattern
    song_version: int = Field(ge=0)
    origin: Origin
    updated_at: Label

    @model_validator(mode="after")
    def _fits(self) -> "Proposal":
        if not 1 <= len(self.pattern.notes) <= MAX_NOTES:
            raise ValueError(f"braucht 1 bis {MAX_NOTES} Noten")
        if self.pattern.events:
            raise ValueError("darf keine Regler enthalten")
        if any(n[0] >= self.pattern.length for n in self.pattern.notes):
            raise ValueError("hat Noten hinter dem Ende des Patterns")
        if self.length < self.pattern.length or self.tick_start + self.length > MAX_TICK:
            raise ValueError("passt nicht in den Song")
        return self
