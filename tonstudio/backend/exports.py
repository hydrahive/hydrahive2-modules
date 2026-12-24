"""Exporte eines Songs: Ablage, Grenzen und Annahme der Stücke. Umgewandelt wird in export_convert.py.

    songs/<song_id>/exports/<export_id>/            fertig: audio.<format> und export.json
    songs/<song_id>/exports/unfinished/<export_id>/ angefangen: order.json und mix.pcm (s24le, stereo, ohne Kopf)

Wie weit ein angefangener Export ist, sagt allein die Länge von ``mix.pcm``. Alles, was Ordner anlegt, verschiebt oder
löscht, läuft unter ``songs.LOCK``: Sonst entstünde ein Song neu, der gerade in den Papierkorb geht.
"""
from __future__ import annotations

import json
import shutil
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from . import songs, storage

PART_BYTES = 16 * 1024 * 1024          # der nginx des Kerns lässt 64 MB je Anfrage durch
FRAME_BYTES = 2 * 3                    # stereo, 24 Bit
MAX_MINUTES = 60
MAX_OPEN = 2                           # je Nutzer und Projekt
EXPIRES_S = 2 * 60 * 60
MAX_STORED = 100                       # fertige Exporte je Projekt …
MAX_STORED_BYTES = 10 * 1000 ** 3      # … und ihre Größe zusammen. Eine Stunde WAV in 24 Bit braucht 1 GB.
KEEP_FREE_BYTES = 2 * 1000 ** 3        # so viel bleibt auf der Platte frei
_HEADER_BYTES = 64 * 1024
UNFINISHED = "unfinished"


class ExportError(RuntimeError):
    """``code`` und ``params`` gehen an den Browser, der Text ist für den Nutzer."""
    def __init__(self, status: int, code: str, message: str, **params) -> None:
        super().__init__(message)
        self.status, self.code, self.params = status, code, params


def not_found() -> ExportError:
    return ExportError(404, "export_not_found", "Diesen Export gibt es nicht oder nicht mehr.")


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
    started: float                                  # Unix-Zeit

    @property
    def total(self) -> int:
        return self.frames * FRAME_BYTES

    @property
    def seconds(self) -> float:
        return self.frames / self.sample_rate

    @property
    def out_bytes(self) -> int:
        """So groß wird die fertige Datei höchstens."""
        if self.format == "mp3":
            return int(self.bitrate * 125 * self.seconds) + _HEADER_BYTES
        return self.total * self.bits // 24 + self.total // 50 + _HEADER_BYTES          # Rauschen macht FLAC 1,6 % größer als WAV


class Entry(Settings):
    export_id: str
    song_id: str
    duration: float
    bytes: int
    created_at: str
    created_by: str


busy: set[str] = set()          # wird gerade umgewandelt und verfällt so lange nicht


def clean(text: str) -> str:
    """Ohne Steuerzeichen, Schreibrichtungs-Zeichen und halbe Unicode-Zeichen"""
    return " ".join("".join(c if c.isprintable() else " " for c in text).split())


def _dirs(project_id: str, *, unfinished: bool, trash: bool = False) -> Iterator[Path]:
    """Ordner aller Exporte. Verknüpfungen, die aus der Ablage hinausführen, zählen nicht."""
    base = (storage.trash_dir if trash else storage.songs_dir)(project_id).resolve()
    for song in base.iterdir():
        parent = song / "exports" / UNFINISHED if unfinished else song / "exports"
        if storage.is_valid_id(song.name) and parent.is_dir() and parent.resolve() == parent:
            yield from (d for d in parent.iterdir() if storage.is_valid_id(d.name) and d.is_dir() and not d.is_symlink())


def _dir(project_id: str, export_id: str, *, unfinished: bool) -> Path | None:
    if not storage.is_valid_id(export_id):
        return None
    return next((d for d in _dirs(project_id, unfinished=unfinished) if d.name == export_id), None)


def _read[T: BaseModel](file: Path, model: type[T]) -> T | None:
    try:
        return model.model_validate(json.loads(file.read_text("utf-8")))
    except (OSError, ValueError):                   # ValidationError ist auch ein ValueError
        return None


def audio_file(folder: Path, entry: Settings) -> Path:
    return folder / f"audio.{entry.format}"


def _entry(folder: Path) -> Entry | None:
    entry = _read(folder / "export.json", Entry)
    if entry is None or entry.export_id != folder.name:
        return None
    file = audio_file(folder, entry)
    if not file.is_file() or file.is_symlink():
        return None
    # Der Ordner sagt, wohin der Export gehört, und die Platte, wie groß er ist.
    return entry.model_copy(update={"song_id": folder.parent.parent.name, "bytes": file.stat().st_size})


def listing(project_id: str) -> list[Entry]:
    """Fertige Exporte, neueste zuerst"""
    with songs.LOCK:
        _drop_expired(project_id)
        found = [e for d in _dirs(project_id, unfinished=False) if (e := _entry(d))]
    return sorted(found, key=lambda e: (e.created_at, e.export_id), reverse=True)


def finished(project_id: str, export_id: str) -> tuple[Path, Entry] | None:
    with songs.LOCK:
        folder = _dir(project_id, export_id, unfinished=False)
        entry = _entry(folder) if folder else None
    return (folder, entry) if folder and entry else None


def _expired(folder: Path, order: Order | None) -> bool:
    if folder.name in busy:
        return False
    return time.time() - (order.started if order else folder.stat().st_mtime) > EXPIRES_S


def _drop_expired(project_id: str) -> None:
    """Auch im Papierkorb: Dort käme sonst niemand mehr an angefangene Exporte heran."""
    for trash in (False, True):
        for d in list(_dirs(project_id, unfinished=True, trash=trash)):
            if _expired(d, _read(d / "order.json", Order)):
                shutil.rmtree(d, ignore_errors=True)


def size_text(n: int) -> str:
    value, unit = (n / 1000 ** 3, "GB") if n >= 1000 ** 3 else (n / 1000 ** 2, "MB")
    return f"{value:.1f} {unit}".replace(".", ",")


def _check_stored(project_id: str, order: Order, running: list[Order]) -> None:
    stored = listing(project_id)
    count = len(stored) + len(running) + 1 - MAX_STORED
    size = sum(e.bytes for e in stored) + sum(o.out_bytes for o in running) + order.out_bytes - MAX_STORED_BYTES
    if count <= 0 and size <= 0:
        return
    oldest: list[Entry] = []
    for e in reversed(stored):
        if count <= 0 and size <= 0:
            break
        oldest.append(e)
        count, size = count - 1, size - e.bytes
    names = ", ".join(f"„{e.name}“ ({e.format.upper()}, {size_text(e.bytes)})" for e in oldest[:5])
    more = f" und {len(oldest) - 5} weitere" if len(oldest) > 5 else ""
    raise ExportError(409, "exports_full", f"Dieses Projekt hat keinen Platz für einen weiteren Export (höchstens {MAX_STORED} Dateien und "
                      f"{size_text(MAX_STORED_BYTES)}). Bitte zuerst ältere löschen: {names}{more}.", export_ids=[e.export_id for e in oldest])


def begin(project_id: str, order: Order) -> str:
    if order.seconds > MAX_MINUTES * 60:
        raise ExportError(422, "export_too_long", f"Ein Export darf höchstens {MAX_MINUTES} Minuten lang sein.")
    with songs.LOCK:
        song = storage.songs_dir(project_id) / order.song_id
        if not storage.is_valid_id(order.song_id) or not (song / "song.json").is_file():
            raise ExportError(404, "song_not_found", "Diesen Song gibt es nicht mehr.")
        _drop_expired(project_id)
        running = [(d, o) for d in _dirs(project_id, unfinished=True) if (o := _read(d / "order.json", Order))]
        own = [d.name for d, o in running if o.created_by == order.created_by]
        if len(own) >= MAX_OPEN:
            raise ExportError(409, "exports_open", f"Es laufen schon {len(own)} Exporte von dir. Bitte warte, bis einer fertig ist, oder brich "
                              "einen ab. Liegen gebliebene verfallen nach 2 Stunden.", export_ids=own)
        _check_stored(project_id, order, [o for _, o in running])
        # Was laufende Exporte noch schreiben werden, ist schon vergeben.
        promised = sum(o.total + o.out_bytes - _size(d) for d, o in running)
        if shutil.disk_usage(song).free < promised + order.total + order.out_bytes + KEEP_FREE_BYTES:
            raise ExportError(507, "disk_full", f"Auf dem Server ist zu wenig Platz frei. Dieser Export braucht {size_text(order.total + order.out_bytes)}.")
        export_id = storage.new_id()
        parent = song / "exports" / UNFINISHED
        parent.mkdir(parents=True, exist_ok=True)
        if parent.resolve() != song.resolve() / "exports" / UNFINISHED:
            raise ExportError(409, "export_failed", "Der Ordner für Exporte ist eine Verknüpfung.")
        storage.write_json(parent / export_id / "order.json", order.model_dump())
    return export_id


def _size(folder: Path) -> int:
    file = folder / "mix.pcm"
    return file.stat().st_size if file.is_file() and not file.is_symlink() else 0


def received(folder: Path, order: Order) -> int:
    """Bytes in ganzen Stücken. Ein halbes am Ende stammt von einem Absturz und wird überschrieben."""
    size = _size(folder)
    return size if size == order.total else min(size, order.total) // PART_BYTES * PART_BYTES


def opened(project_id: str, export_id: str, user: str) -> tuple[Path, Order]:
    """Angefangener Export. Weiterführen kann ihn nur, wer ihn begonnen hat."""
    folder = _dir(project_id, export_id, unfinished=True)
    order = _read(folder / "order.json", Order) if folder else None
    if folder is None or order is None or order.created_by != user or _expired(folder, order):
        raise not_found()
    return folder, order


def delete(project_id: str, export_id: str) -> None:
    with songs.LOCK:
        folders = [d for unfinished in (False, True) if (d := _dir(project_id, export_id, unfinished=unfinished))]
        if not folders:
            raise not_found()
        for d in folders:
            shutil.rmtree(d)
