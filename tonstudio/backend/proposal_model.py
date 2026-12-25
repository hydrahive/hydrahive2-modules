"""Format eines Vorschlags (``proposals/<id>.json`` im Song-Ordner): Noten (``Proposal``), ein neuer Songablauf
(``Arrangement``), ein neuer Liedtext (``Lyrics``) oder ein neuer Mix (``MixProposal``), ``kind`` unterscheidet sie. Noten und Klang prüfen die Modelle des Songs."""
from __future__ import annotations

import re
import unicodedata
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, TypeAdapter, model_validator

from .lyrics import clean
from .mix_changes import MixChanges
from .song_model_base import MAX_TICK, Tick
from .song_model_midi import Id, Length, Midi7, Pattern

Kind = Literal["beat", "bass", "melody", "accompaniment"]
State = Literal["open", "accepted", "discarded"]
MAX_NOTES = 5_000          # je Vorschlag, ein Song fasst 100.000
MAX_TITLE = 120            # wie Pattern- und Spurnamen
MAX_REASON = 1_000
MAX_ORDER = 200            # So viele Abschnitte fasst ein Song (song_model.py, ``LIMITS.sections`` in frontend/edit/limits.ts).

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


class _Common(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: Id
    state: State = "open"
    title: Title
    reason: Reason = ""
    song_version: int = Field(ge=0)
    origin: Origin
    updated_at: Label


class Proposal(_Common):
    """``length`` ist die Länge des Blocks. Ist er länger als das Pattern, wiederholt es sich."""
    kind: Kind
    target: Target
    tick_start: Tick
    length: Length
    pattern: Pattern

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


class SectionThen(BaseModel):
    """Abschnitt, wie er beim Ablegen im Song stand. Der Name bleibt Zeichen für Zeichen, sonst ließe er sich nicht vergleichen."""
    model_config = ConfigDict(extra="ignore")
    id: Id
    name: str = Field(default="", max_length=80)
    tick_start: Tick
    tick_end: Tick


class Arrangement(_Common):
    """Neuer Songablauf. ``sections`` sind alle Abschnitte des Songs beim Ablegen, der Reihe nach: Steht der Song inzwischen anders,
    gilt der Vorschlag nicht mehr. ``order`` nennt ihre IDs, wie sie danach aufeinander folgen, auch mehrfach oder gar nicht."""
    kind: Literal["arrangement"]
    sections: list[SectionThen] = Field(min_length=1, max_length=MAX_ORDER)
    order: list[Id] = Field(min_length=1, max_length=MAX_ORDER)

    @model_validator(mode="after")
    def _fits(self) -> "Arrangement":
        ids = [s.id for s in self.sections]
        if len(set(ids)) < len(ids):
            raise ValueError("nennt zwei Abschnitte mit derselben ID")
        ends = [0, *(s.tick_end for s in self.sections)]
        if any(s.tick_start < end or s.tick_end <= s.tick_start for s, end in zip(self.sections, ends)):
            raise ValueError("hat Abschnitte, die sich überlappen oder nicht der Reihe nach stehen")
        if not set(self.order) <= set(ids):
            raise ValueError("nennt einen Abschnitt, den es nicht gibt")
        if self.order == ids:
            raise ValueError("ändert den Ablauf nicht")
        return self


# Drehen die Schreibrichtung um (Bidi_Control in Unicode): Damit zeigte eine Zeile etwas anderes, als in ihr steht. ZWJ und ZWNJ
# bleiben, ohne sie zerfielen Emojis und persische Wörter.
_TURNING = re.compile("[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]")


def clean_lyrics(text: str) -> str:
    """Mehrzeilig, mit Bereinigung und Grenze des gespeicherten Liedtexts. ``ValueError``: zu lang"""
    return clean(_TURNING.sub("", text))


def is_blank(text: str) -> bool:
    return all(c.isspace() or unicodedata.category(c) in _INVISIBLE for c in text)


class Lyrics(_Common):
    """Neuer Liedtext, ``text`` ist immer der ganze. ``before`` galt beim Ablegen: Steht im Song inzwischen ein anderer, ginge der beim
    Übernehmen verloren."""
    kind: Literal["lyrics"]
    text: Annotated[str, AfterValidator(clean_lyrics)]
    before: Annotated[str, AfterValidator(clean_lyrics)]

    @model_validator(mode="after")
    def _fits(self) -> "Lyrics":
        if is_blank(self.text):
            raise ValueError("ist leer")
        if self.text == self.before:
            raise ValueError("ändert den Liedtext nicht")
        return self


class MixProposal(_Common):
    """Neue Reglerstellungen. Was ``changes`` nicht nennt, bleibt beim Übernehmen, wie es ist."""
    kind: Literal["mix"]
    changes: MixChanges


_Any = Proposal | Arrangement | Lyrics | MixProposal
_ANY: TypeAdapter[_Any] = TypeAdapter(Annotated[_Any, Field(discriminator="kind")])


def checked(data: dict) -> dict:
    """Geprüfter Vorschlag jeder Art, bereit zum Speichern. Passt etwas nicht: ``ValidationError``"""
    return _ANY.validate_python(data).model_dump(mode="json")
