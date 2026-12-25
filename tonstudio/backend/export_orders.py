"""Bestellungen und Einträge der Exporte: was angenommen wird, wie groß es wird und was auf der Platte steht.

Eine Bestellung liegt als ``order.json`` im Workspace, dort kann sie jedes Projektmitglied ändern. Deshalb gelten alle Grenzen
hier und nicht nur in den Routen: Beim Lesen wird genauso geprüft wie beim Annehmen."""
from __future__ import annotations

import re
import unicodedata
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

from . import scores
from .song_model import MAX_TRACKS, SectionKind
from .song_model_midi import Id

FRAME_BYTES = 2 * 3                    # stereo, 24 Bit
MAX_FILES = MAX_TRACKS + 1             # Einzelspuren und der Mix
MAX_LYRICS = 100_000                   # Zeichen
_HEADER_BYTES = 64 * 1024
_EXTRAS_BYTES = scores.MAX_BYTES + 3_000_000          # MIDI, Texte und Verzeichnis eines Pakets


def clean(text: str) -> str:
    """Ohne Steuerzeichen, Schreibrichtungs-Zeichen und halbe Unicode-Zeichen"""
    return " ".join("".join(c if c.isprintable() else " " for c in text).split())


def safe_name(text: str, length: int = 120) -> str:
    """Ohne Zeichen, die ein Betriebssystem in Dateinamen nicht mag, und kurz genug (255 Byte samt Nummer und Endung). Kann leer sein."""
    name = re.sub(r'[\\/:*?"<>|]', "_", unicodedata.normalize("NFC", clean(text)))[:length]
    return name.encode()[:200].decode(errors="ignore").strip(" .")


def _clean_lines(text: str | None) -> str | None:
    lines = "".join(c if c.isprintable() or c in "\n\t" else "" for c in (text or "").replace("\r\n", "\n").replace("\r", "\n"))
    return lines.strip("\n") + "\n" if lines.strip() else None


Line = Annotated[str, AfterValidator(clean)]


class Settings(BaseModel):
    name: str = Field(default="", max_length=200)
    format: Literal["wav", "flac", "mp3"]
    bits: Literal[16, 24] = 24                      # zählt bei wav und flac
    bitrate: Literal[192, 256, 320] = 320           # zählt bei mp3
    sample_rate: Literal[44100, 48000]


class Order(Settings):
    song_id: str
    frames: int = Field(ge=1)
    created_by: str
    started: float = Field(allow_inf_nan=False)     # Unix-Zeit

    @property
    def raw_names(self) -> list[str]:
        """Dateien mit den Rohdaten"""
        return ["mix.pcm"]

    @property
    def frame_bytes(self) -> int:
        """Ein Wert je Kanal, 24 Bit"""
        return FRAME_BYTES

    @property
    def file_bytes(self) -> int:
        """Rohdaten je Datei"""
        return self.frames * self.frame_bytes

    @property
    def total(self) -> int:
        return self.file_bytes * len(self.raw_names)

    @property
    def seconds(self) -> float:
        return self.frames / self.sample_rate

    @property
    def out_bytes(self) -> int:
        """So groß wird die fertige Datei höchstens."""
        if self.format == "mp3":
            return int(self.bitrate * 125 * self.seconds) + _HEADER_BYTES
        return self.total * self.bits // 24 + self.total // 50 + _HEADER_BYTES          # Rauschen macht FLAC 1,6 % größer als WAV

    @property
    def peak_bytes(self) -> int:
        """So viel liegt beim Umwandeln höchstens zugleich auf der Platte."""
        return self.total + self.out_bytes


class PackageFile(BaseModel):
    kind: Literal["mix", "track", "group"]
    name: Line = Field(default="", max_length=200)
    track_ids: list[Id] = Field(default_factory=list, max_length=MAX_TRACKS)


class PackageSection(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)
    name: Line = Field(default="", max_length=80)
    kind: SectionKind = "other"
    t_start: float = Field(ge=0, le=86400)          # Sekunden ab Anfang der Dateien
    t_end: float = Field(ge=0, le=86400)

    @model_validator(mode="after")
    def _range(self) -> PackageSection:
        if self.t_end <= self.t_start:
            raise ValueError("t_end muss nach t_start liegen")
        return self


class PackageInfo(BaseModel):
    """Was neben dem Klang im Paket steht"""
    model_config = ConfigDict(allow_inf_nan=False)
    song_version: int = Field(ge=1, le=10 ** 9)
    bpm: float = Field(gt=0, le=400)
    key: Line | None = Field(default=None, max_length=40)
    loudness: float | None = Field(default=None, ge=-200, le=100)          # LUFS
    sections: list[PackageSection] = Field(default_factory=list, max_length=200)
    lyrics: Annotated[str | None, AfterValidator(_clean_lines)] = Field(default=None, max_length=MAX_LYRICS)
    lyrics_version: int | None = Field(default=None, ge=1, le=10 ** 9)          # lyrics.py, ``None``: Text ohne Version
    files: list[PackageFile] = Field(min_length=1, max_length=MAX_FILES)

    @model_validator(mode="after")
    def _one_mix(self) -> PackageInfo:
        if sum(f.kind == "mix" for f in self.files) != 1:
            raise ValueError("Genau eine Datei muss der Mix sein")
        return self


class Package(Order, PackageInfo):
    """Mix und Einzelspuren, alle gleich lang, zusammen als ZIP"""
    format: Literal["zip"] = "zip"
    audio: Literal["wav", "flac"]

    @property
    def raw_names(self) -> list[str]:
        return [f"{i}.pcm" for i in range(len(self.files))]

    def single(self, i: int = 0) -> Order:
        """Eine Datei des Pakets, bestellt wie ein einzelner Export"""
        file = self.files[i]
        name = self.name if file.kind == "mix" else f"{self.name} – {file.name}" if file.name else self.name
        return Order(name=name[:200], format=self.audio, bits=self.bits, sample_rate=self.sample_rate, song_id=self.song_id,
                     frames=self.frames, created_by=self.created_by, started=self.started)

    @property
    def out_bytes(self) -> int:
        return len(self.files) * self.single().out_bytes + _EXTRAS_BYTES

    @property
    def peak_bytes(self) -> int:
        """Rohdaten verschwinden, sobald sie im ZIP sind. Die Datei, die gerade hineinkommt, liegt dreimal da: roh, umgewandelt
        und im ZIP. Am meisten braucht es deshalb bei der ersten oder bei der letzten."""
        n, raw, done = len(self.files), self.file_bytes, self.single().out_bytes
        return max(n * raw + 2 * done, raw + (n + 1) * done) + _EXTRAS_BYTES


class Entry(Settings):
    format: Literal["wav", "flac", "mp3", "zip"]
    export_id: str
    song_id: str
    duration: float = Field(ge=0, allow_inf_nan=False)
    bytes: int
    created_at: str
    created_by: str
