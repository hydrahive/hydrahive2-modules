"""Song-Format ``hydrahive.song`` v2 (SPEC.md §5.1, SPEC-STUDIO.md §4). Noten und MIDI-Spuren: song_model_midi.py.

Clip- und Spurfelder heißen GENAU wie im Video-Editor (videoeditor/backend/models.py: AudioClip, AudioTrack),
damit das Media-Studio eine Spur durch Kopieren der Felder übernehmen kann (Entscheidung E3). Alles darüber hinaus
ist optional, damit alte Songs und Video-Editor-Spuren gültig bleiben.
"""
from __future__ import annotations

import json
import re
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel, ConfigDict, Discriminator, Field, SerializerFunctionWrapHandler, Tag, model_serializer, model_validator)

from .song_model_automation import MAX_AUTOMATION_POINTS, count_points
from .song_model_base import FastDict, FastList, Tick
from .song_model_fx import Returns
from .song_model_loop import MAX_SLOTS, AudioLoop
from .song_model_midi import (
    PPQ, Chord, Id, MidiTrack, Pattern, SignaturePoint, SlotName, TempoPoint, TrackBase, TrackGroup)
from .song_model_mix import MAX_MIX_POINTS, MAX_MIXES, Master, Mix, mixed_channels
from .song_model_pad import MAX_PADS

FORMAT = "hydrahive.song"
FORMAT_VERSION = 2
DEFAULT_BPM = 120.0

MAX_TRACKS = 64
MAX_GROUPS = MAX_TRACKS           # leere Gruppen gibt es nicht
MAX_NOTES = 100_000
MAX_EVENTS = 200_000               # Regler, Tonhöhenrad usw. kommen beim Import dichter als Noten
MAX_PARTS = 2_000
MAX_PATTERNS = 5_000
MAX_CLIPS = 5_000
MAX_POINTS = 20_000                # je Akkorde, Tempo- und Taktwechsel
MAX_LOOSE_BYTES = 4_000_000        # frei geformte Teile zusammen, sie landen in jeder Version
OPTIONAL_FIELDS = ("groups", "returns", "mixes")       # fehlen im Song, wenn sie leer sind
MAX_DEPTH = 50                     # für frei geformte Teile (Effekte, Liedtext, Noten)

SectionKind = Literal["intro", "verse", "prechorus", "chorus", "bridge", "solo", "outro", "other"]


class SongFormatError(ValueError):
    """Eine Song-Datei hat ein Format, das dieses Modul nicht kennt."""


# Tempo eines Clips als Faktor, wie ``CLIP_TEMPO`` in frontend/edit/clipTime.ts
CLIP_TEMPO = (0.5, 2.0)


class Clip(BaseModel):
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)
    id: Id
    source_rel: str = Field(min_length=1, max_length=500)
    t_start: float = Field(default=0.0, ge=0)
    src_start: float = Field(default=0.0, ge=0)
    src_end: float = Field(gt=0)
    gain_db: float = Field(default=0.0, ge=-60, le=24)
    fade_in: float = Field(default=0.0, ge=0)
    fade_out: float = Field(default=0.0, ge=0)
    # Schneller oder langsamer bei gleicher Tonhöhe: Auf der Zeitachse dauert der Clip (src_end - src_start) / tempo
    tempo: float = Field(default=1.0, ge=CLIP_TEMPO[0], le=CLIP_TEMPO[1])

    @model_validator(mode="after")
    def _range(self) -> "Clip":
        if self.src_end <= self.src_start:
            raise ValueError("src_end muss nach src_start liegen")
        return self

    @model_serializer(mode="wrap")
    def _only_if_set(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """Ein Clip im eigenen Tempo der Datei hat kein Feld ``tempo``: Alte Songs bleiben gleich."""
        out = handler(self)
        if out.get("tempo") == 1:
            del out["tempo"]
        return out


class Track(TrackBase):
    """Audiospur."""
    kind: Literal["audio"] = "audio"
    clips: FastList[Clip] = Field(default_factory=list)
    # Platz → Loop. Ohne Plätze fehlt das Feld (``TrackBase._only_if_set``)
    slots: FastDict[SlotName, AudioLoop] = Field(default_factory=dict)

    @model_validator(mode="before")
    @classmethod
    def _no_parts(cls, data: Any) -> Any:
        if isinstance(data, dict) and data.get("parts"):
            raise ValueError("Eine Audiospur kann keine Noten-Blöcke enthalten")
        return data


def _track_kind(value: Any) -> str | None:
    """Fehlt ``kind``, ist es eine Audiospur (v1, Video-Editor)."""
    if isinstance(value, dict):
        return value.get("kind", "audio")
    return getattr(value, "kind", None)


AnyTrack = Annotated[
    Annotated[Track, Tag("audio")] | Annotated[MidiTrack, Tag("midi")], Discriminator(_track_kind)]


class Section(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: Id
    name: str = Field(default="", max_length=80)
    kind: SectionKind = "other"
    tick_start: Tick = 0
    tick_end: Tick
    lyrics_section: str | None = Field(default=None, max_length=80)

    @model_validator(mode="after")
    def _range(self) -> "Section":
        if self.tick_end <= self.tick_start:
            raise ValueError("tick_end muss nach tick_start liegen")
        return self


class Ref(BaseModel):
    """Verweis auf Liedtext bzw. Noten (§5.2, §5.4). ``None`` = noch nichts verknüpft."""
    model_config = ConfigDict(extra="allow")
    ref: str | dict | None = None


def _items(value: Any, key: str) -> int:
    """Einträge in ``value[key]``; 0, wenn die Form nicht stimmt (das meldet danach die Feldprüfung)."""
    found = value.get(key) if isinstance(value, dict) else None
    return len(found) if isinstance(found, (list, dict)) else 0


def check_limits(data: dict) -> None:
    """Nur zählen: billig, auch bei sehr großen Anfragen."""
    tracks = data.get("tracks") if isinstance(data.get("tracks"), list) else []
    groups = data.get("groups") if isinstance(data.get("groups"), list) else []
    mixes = data.get("mixes") if isinstance(data.get("mixes"), list) else []
    patterns = data["patterns"].values() if isinstance(data.get("patterns"), dict) else []
    for label, count, limit in (
        ("Spuren", len(tracks), MAX_TRACKS),
        ("Gruppen", _items(data, "groups"), MAX_GROUPS),
        ("Noten", sum(_items(p, "notes") for p in patterns), MAX_NOTES),
        ("Ereignisse", sum(_items(p, "events") for p in patterns), MAX_EVENTS),
        ("Blöcke", sum(_items(t, "parts") for t in tracks), MAX_PARTS),
        ("Patterns", len(patterns), MAX_PATTERNS),
        ("Clips", sum(_items(t, "clips") for t in tracks), MAX_CLIPS),
        ("Pads", sum(_items(t, "pads") for t in tracks), MAX_TRACKS * MAX_PADS),
        ("Plätze", sum(_items(t, "slots") for t in tracks), MAX_TRACKS * MAX_SLOTS),
        ("Akkorde", _items(data, "chords"), MAX_POINTS),
        ("Tempowechsel", _items(data, "tempo_map"), MAX_POINTS),
        ("Taktwechsel", _items(data, "signature_map"), MAX_POINTS),
        ("Automations-Punkte", sum(count_points(x) for x in (*tracks, *groups, data.get("master"))), MAX_AUTOMATION_POINTS),
        ("Mix-Stände", len(mixes), MAX_MIXES),
        ("Spuren in einem Mix-Stand", max((_items(m, "tracks") for m in mixes), default=0), MAX_TRACKS),
        ("Gruppen in einem Mix-Stand", max((_items(m, "groups") for m in mixes), default=0), MAX_GROUPS),
        ("Automations-Punkte in den Mix-Ständen", sum(map(count_points, mixed_channels(mixes))), MAX_MIX_POINTS),
    ):
        if count > limit:
            raise ValueError(f"Zu viele {label}: {count:,} (höchstens {limit:,})".replace(",", "."))


def _check_depth(values: list) -> None:
    """Ohne Rekursion: Sehr tiefe Daten bringen sonst erst das Speichern zum Absturz."""
    for _ in range(MAX_DEPTH):
        values = [c for v in values if isinstance(v, (dict, list)) for c in (v.values() if isinstance(v, dict) else v)]
        if not values:
            return
    raise ValueError(f"Der Song ist zu tief verschachtelt (höchstens {MAX_DEPTH} Ebenen)")


def _check_map(name: str, points: list) -> None:
    if points[0].tick != 0:
        raise ValueError(f"Die {name} muss bei Tick 0 beginnen")
    if any(b.tick <= a.tick for a, b in zip(points, points[1:])):
        raise ValueError(f"Die {name} muss aufsteigend sein, ohne doppelte Ticks")


def _used_groups(groups: list[TrackGroup], tracks: list) -> list[TrackGroup]:
    """Gruppen mit mindestens einer Spur. Jede steht am Stück, sonst hätte sie in der Spurliste mehrere Kopfzeilen."""
    ids = [g.id for g in groups]
    if len(set(ids)) < len(ids):
        raise ValueError(f"Zwei Gruppen haben dieselbe ID {next(i for i in ids if ids.count(i) > 1)}")
    seen: set[str] = set()
    before = None
    for t in tracks:
        if t.group is not None and t.group not in ids:
            raise ValueError(f"Spur {t.id} gehört zur Gruppe {t.group}, die im Song fehlt")
        if t.group != before and t.group in seen:
            raise ValueError(f"Die Spuren der Gruppe {t.group} stehen nicht beieinander")
        before = t.group
        if t.group is not None:
            seen.add(t.group)
    return [g for g in groups if g.id in seen]


class SongIn(BaseModel):
    """Was ein Client schreiben darf. ``id``, ``format``, ``version`` setzt der Server."""
    model_config = ConfigDict(extra="ignore")
    title: str = Field(default="Neuer Song", min_length=1, max_length=200)
    ppq: Literal[480] = PPQ
    # Anzeige-Werte: folgen immer dem ersten Eintrag der Karten
    bpm: float | None = Field(default=None, gt=0, le=400)
    time_signature: str = Field(default="4/4", pattern=r"^\d{1,2}/\d{1,2}$")
    tempo_map: FastList[TempoPoint]
    signature_map: FastList[SignaturePoint]
    key: str | None = Field(default=None, max_length=40)
    chords: FastList[Chord] = Field(default_factory=list)
    sections: FastList[Section] = Field(default_factory=list, max_length=200)
    patterns: FastDict[Id, Pattern] = Field(default_factory=dict)
    tracks: FastList[AnyTrack] = Field(default_factory=list)
    groups: FastList[TrackGroup] = Field(default_factory=list)
    master: Master = Field(default_factory=Master)
    returns: Returns = Field(default_factory=Returns)
    mixes: FastList[Mix] = Field(default_factory=list)
    lyrics: Ref = Field(default_factory=Ref)
    score: Ref = Field(default_factory=Ref)

    @model_validator(mode="before")
    @classmethod
    def _prepare(cls, data: Any) -> Any:
        """Grenzen zuerst (bevor 100.000 Noten einzeln geprüft werden), dann fehlende Karten aus den Anzeige-Werten."""
        if not isinstance(data, dict):
            return data
        check_limits(data)
        data = dict(data)
        if not data.get("tempo_map"):
            bpm = data.get("bpm")
            data["tempo_map"] = [{"tick": 0, "bpm": DEFAULT_BPM if bpm is None else bpm}]
        if not data.get("signature_map"):
            m = re.fullmatch(r"([0-9]{1,2})/([0-9]{1,2})", str(data.get("time_signature", "4/4")))
            num, den = (int(m[1]), int(m[2])) if m else (4, 4)     # falsche Form meldet das Feld time_signature
            data["signature_map"] = [{"tick": 0, "num": num, "den": den}]
        return data

    @model_validator(mode="after")
    def _consistent(self) -> "SongIn":
        _check_map("Tempokarte", self.tempo_map)
        _check_map("Taktkarte", self.signature_map)
        self.bpm = self.tempo_map[0].bpm
        self.time_signature = f"{self.signature_map[0].num}/{self.signature_map[0].den}"
        ids = [t.id for t in self.tracks]
        if len(set(ids)) < len(ids):
            raise ValueError(f"Zwei Spuren haben dieselbe ID {next(i for i in ids if ids.count(i) > 1)}")
        self.groups = _used_groups(self.groups, self.tracks)
        mixes = [m.id for m in self.mixes]
        if len(set(mixes)) < len(mixes):
            raise ValueError(f"Zwei Mix-Stände haben dieselbe ID {next(i for i in mixes if mixes.count(i) > 1)}")
        for t in self.tracks:
            for part in getattr(t, "parts", ()):
                if part.pattern_id not in self.patterns:
                    raise ValueError(f"Block {part.id} zeigt auf das Pattern {part.pattern_id}, das im Song fehlt")
            for slot, pattern_id in (t.slots.items() if isinstance(t, MidiTrack) else ()):
                if pattern_id not in self.patterns:
                    raise ValueError(f"Platz {slot} der Spur {t.id} zeigt auf das Pattern {pattern_id}, das im Song fehlt")
        _check_depth([dict(self.lyrics), dict(self.score), *(t.inserts for t in self.tracks)])
        loose = [self.lyrics.model_dump(), self.score.model_dump(), [[t.inserts, t.sends] for t in self.tracks],
                 *(c.sends for m in self.mixes for c in (*m.tracks.values(), *m.groups.values()))]
        try:
            size = len(json.dumps(loose, allow_nan=False, ensure_ascii=False).encode("utf-8"))
        except (TypeError, ValueError) as e:
            raise ValueError("Der Song enthält Werte, die sich nicht speichern lassen (z. B. NaN)") from e
        if size > MAX_LOOSE_BYTES:
            raise ValueError(f"Effekte, Liedtext und Noten sind zusammen zu groß "
                             f"(höchstens {MAX_LOOSE_BYTES // 1_000_000} MB)")
        return self

    @model_serializer(mode="wrap")
    def _without_empty(self, handler: SerializerFunctionWrapHandler) -> dict[str, Any]:
        """Sonst wäre jeder ältere Song beim nächsten Speichern „geändert“."""
        out = handler(self)
        for field in OPTIONAL_FIELDS:
            if not out.get(field):
                out.pop(field, None)
        return out
