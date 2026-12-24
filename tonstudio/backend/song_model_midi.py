"""Song-Format v2, Teil Noten: Karten, Patterns, Blöcke, Instrument, MIDI-Spur (SPEC-STUDIO.md §4).

Alle Zeiten in Ticks (480 je Viertel). Noten und Ereignisse sind kurze Listen statt Objekte, damit 100.000 Noten
in Datei und Übertragung klein bleiben:

    Note      [Tick, Dauer, Tonhöhe, Anschlag] und optional {"p": Wahrscheinlichkeit, "r": Wirbel, "s": Verschiebung}
    Ereignis  [Tick, "cc", Nr, Wert] · [Tick, "bend", 0–16383] · [Tick, "program", 0–127] · [Tick, "pressure", 0–127]
"""
from __future__ import annotations

from typing import Annotated, Any, Literal, TypedDict, TypeVar

from pydantic import (
    BaseModel, ConfigDict, FailFast, Field, SerializerFunctionWrapHandler, StrictBool, WrapValidator, model_serializer,
    model_validator)

from .song_model_dynamics import Sidechain
from .song_model_fx import Effects, Shares
from .song_model_pad import Pad

PPQ = 480
MAX_TICK = 1_000_000_000          # rund 290 Stunden bei 120 BPM; hält Rechnungen im Browser exakt

Tick = Annotated[int, Field(ge=0, le=MAX_TICK)]
Length = Annotated[int, Field(ge=1, le=MAX_TICK)]
Midi7 = Annotated[int, Field(ge=0, le=127)]
Id = Annotated[str, Field(min_length=1, max_length=64)]
# Pattern-Plätze einer MIDI-Spur, wie SLOTS in frontend/edit/limits.ts
SlotName = Literal["A", "B", "C", "D", "E", "F", "G", "H"]
Role = Literal["full", "vocals", "drums", "bass", "other", "fx", "guide"]


def _entry_by_entry(value: Any, handler: Any) -> Any:
    if not isinstance(value, dict):
        return handler(value)
    out: dict = {}
    for k, v in value.items():
        out.update(handler({k: v}))
    return out


# Jede Liste und jedes Wörterbuch im Song hört beim ersten kaputten Eintrag auf. Sonst sammelt pydantic alle Fehler:
# 200.000 kaputte Ereignisse (1,4 MB) kosteten 2,3 GB Speicher. ``FailFast`` gilt für Wörterbücher erst ab
# pydantic 2.14, ältere brechen damit schon beim Laden ab. Deshalb prüft ``FastDict`` Eintrag für Eintrag.
T = TypeVar("T")
K = TypeVar("K")
FastList = Annotated[list[T], FailFast()]
FastDict = Annotated[dict[K, T], WrapValidator(_entry_by_entry)]


class NoteExtra(TypedDict, total=False):
    p: Annotated[float, Field(ge=0, le=1)]
    r: Annotated[int, Field(ge=1, le=8)]
    s: Annotated[int, Field(ge=-MAX_TICK, le=MAX_TICK)]


Velocity = Annotated[int, Field(ge=1, le=127)]
Note = tuple[Tick, Length, Midi7, Velocity] | tuple[Tick, Length, Midi7, Velocity, NoteExtra]
Event = (
    tuple[Tick, Literal["cc"], Midi7, Midi7]
    | tuple[Tick, Literal["bend"], Annotated[int, Field(ge=0, le=16383)]]
    | tuple[Tick, Literal["program", "pressure"], Midi7]
)


class TempoPoint(BaseModel):
    """Mit ``ramp`` läuft das Tempo gleichmäßig über die Ticks bis zum nächsten Punkt, sonst springt es dort. Nach dem
    letzten Punkt gibt es kein Ziel, sein Tempo gilt dann einfach weiter."""
    model_config = ConfigDict(extra="ignore")
    tick: Tick = 0
    bpm: float = Field(gt=0, le=400)
    ramp: StrictBool = False

    @model_serializer(mode="wrap")
    def _only_real_ramps(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """Ohne Rampe fehlt das Feld. Sonst wäre jeder ältere Song beim nächsten Speichern „geändert“."""
        out = handler(self)
        if not self.ramp:
            out.pop("ramp", None)
        return out


class SignaturePoint(BaseModel):
    model_config = ConfigDict(extra="ignore")
    tick: Tick = 0
    num: int = Field(ge=1, le=99)
    den: Literal[1, 2, 4, 8, 16, 32, 64]


class Chord(BaseModel):
    model_config = ConfigDict(extra="ignore")
    tick: Tick = 0
    name: str = Field(min_length=1, max_length=40)


class GridRow(TypedDict, total=False):
    """Zeile des Beatcomputers. ``swing`` ersetzt den des Rasters, auch mit 0. Was fehlt, sagt nichts."""
    mute: StrictBool
    solo: StrictBool
    swing: Annotated[float, Field(ge=0, le=1)]


# Tonhöhe als Text, ohne führende Null. Mehr als 128 Zeilen gibt es damit nicht.
RowName = Annotated[str, Field(pattern=r"^(0|[1-9][0-9]?|1[01][0-9]|12[0-7])$")]


class Grid(BaseModel):
    model_config = ConfigDict(extra="ignore")
    steps: int = Field(default=16, ge=1, le=256)
    swing: float = Field(default=0.0, ge=0, le=1)
    rows: FastDict[RowName, GridRow] = Field(default_factory=dict)

    @model_serializer(mode="wrap")
    def _only_real_rows(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """Ohne Zeilen fehlt das Feld, siehe ``TempoPoint``. Auch hier gilt: nur ein solcher Haken je Klasse."""
        out = handler(self)
        if not self.rows:
            out.pop("rows", None)
        return out


class Pattern(BaseModel):
    model_config = ConfigDict(extra="ignore")
    name: str = Field(default="", max_length=120)
    kind: Literal["notes", "drums"] = "notes"
    length: Length
    grid: Grid = Field(default_factory=Grid)
    notes: FastList[Note] = Field(default_factory=list)
    events: FastList[Event] = Field(default_factory=list)


class Part(BaseModel):
    """Block auf der Zeitachse. Ist er länger als sein Pattern, wiederholt es sich."""
    model_config = ConfigDict(extra="ignore")
    id: Id
    pattern_id: Id
    tick_start: Tick = 0
    length: Length
    offset: Tick = 0
    mute: bool = False


class Instrument(BaseModel):
    model_config = ConfigDict(extra="ignore")
    # „builtin“ oder die ID einer eigenen Klangbank (storage.new_id), nie ein Pfad
    soundfont: str = Field(default="builtin", pattern=r"^(builtin|[a-f0-9]{32})$")
    bank: int = Field(default=0, ge=0, le=16383)
    program: Midi7 = 0
    drums: bool = False
    drum_map: str = Field(default="gm", min_length=1, max_length=64)


class TrackGroup(BaseModel):
    """Spuren unter einer gemeinsamen Kopfzeile. Welche dazugehören, steht an der Spur (``TrackBase.group``). Lautstärke und
    Panorama wirken auf die Summe ihrer Spuren, mit denselben Grenzen wie an der Spur."""
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)
    id: Id
    name: str = Field(default="", max_length=120)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    mute: bool = False
    solo: bool = False
    gain_db: float = Field(default=0.0, ge=-60, le=24)
    pan: float = Field(default=0.0, ge=-1.0, le=1.0)
    effects: Effects = Field(default_factory=Effects)
    sends: Annotated[FastDict[str, float], Shares] = Field(default_factory=dict)
    sidechain: Sidechain = Field(default_factory=Sidechain)

    @model_serializer(mode="wrap")
    def _only_if_set(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """In Grundstellung fehlen die Felder, siehe ``TempoPoint``."""
        out = handler(self)
        for field in ("gain_db", "pan", "effects", "sends", "sidechain"):
            if not out.get(field):
                out.pop(field, None)
        return out


class TrackBase(BaseModel):
    """Kanalzug-Felder, die Audio- und MIDI-Spuren gemeinsam haben. ``effects`` ist die Kette vor dem Fader, ``sends`` nennt die
    Anteile für Hall und Echo (``reverb``, ``echo``). ``inserts`` und ``automation`` werden unverändert durchgereicht."""
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)
    id: Id
    name: str = Field(default="Spur", max_length=120)
    role: Role = "full"
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$")
    gain_db: float = Field(default=0.0, ge=-60, le=24)
    pan: float = Field(default=0.0, ge=-1.0, le=1.0)
    mute: bool = False
    solo: bool = False
    inserts: FastList[dict[str, Any]] = Field(default_factory=list, max_length=64)
    effects: Effects = Field(default_factory=Effects)
    sends: Annotated[FastDict[str, float], Shares] = Field(default_factory=dict)
    sidechain: Sidechain = Field(default_factory=Sidechain)
    automation: FastList[dict[str, Any]] = Field(default_factory=list)
    group: Id | None = None            # ID aus ``groups``

    @model_serializer(mode="wrap")
    def _only_if_set(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """Diese Felder fehlen, wenn sie nichts sagen, siehe ``TempoPoint``. Pydantic kennt je Klasse nur einen solchen
        Haken: Ein zweiter in ``MidiTrack`` würde diesen hier ersetzen."""
        out = handler(self)
        for field in ("group", "frozen", "slots", "pads", "effects", "sidechain"):
            if not out.get(field):
                out.pop(field, None)
        return out


class MidiTrack(TrackBase):
    kind: Literal["midi"] = "midi"
    role: Role = "other"
    instrument: Instrument = Field(default_factory=Instrument)
    transpose: int = Field(default=0, ge=-127, le=127)
    velocity_offset: int = Field(default=0, ge=-127, le=127)
    delay_ms: float = Field(default=0.0, ge=-1000, le=1000)
    parts: FastList[Part] = Field(default_factory=list)
    # Eingefroren: Den Klang rechnet der Browser selbst, hier steht nur, dass es so ist
    frozen: StrictBool = False
    # Platz → Pattern-ID. Ein Platz hält sein Pattern im Song, auch wenn kein Block es benutzt
    slots: FastDict[SlotName, Id] = Field(default_factory=dict)
    # Tonhöhe im Pattern (ohne ``transpose``) → eigenes Sample
    pads: FastDict[RowName, Pad] = Field(default_factory=dict)

    @model_validator(mode="before")
    @classmethod
    def _no_clips(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("clips"):
            raise ValueError("Eine MIDI-Spur kann keine Audio-Clips enthalten")
        return data
