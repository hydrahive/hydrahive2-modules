"""Exporte eines Songs: Ablage, Grenzen und Annahme der Stücke. Umgewandelt wird in export_convert.py.

    songs/<song_id>/exports/<export_id>/            fertig: audio.<format> und export.json
    songs/<song_id>/exports/unfinished/<export_id>/ angefangen: order.json und mix.pcm (s24le, stereo, ohne Kopf)

Wie weit ein angefangener Export ist, sagt allein die Länge von ``mix.pcm``. Alles, was Ordner anlegt, verschiebt oder
löscht, läuft unter ``songs.LOCK``: Sonst entstünde ein Song neu, der gerade in den Papierkorb geht. Vor Projektmitgliedern,
die im Workspace Dateien vertauschen, schützt die Sperre nicht: Dafür wird nur über geöffnete Ordner gearbeitet (nofollow.py).
"""
from __future__ import annotations

import os
import shutil
import time
from typing import BinaryIO, Literal

from pydantic import BaseModel, Field

from . import songs, storage
from .export_places import UNFINISHED, base, find, read, walk
from .nofollow import Folder, Untrusted

PART_BYTES = 16 * 1024 * 1024          # passt durch jeden nginx des Kerns und hält den Speicher klein
FRAME_BYTES = 2 * 3                    # stereo, 24 Bit
MAX_MINUTES = 60
MAX_OPEN = 2                           # je Nutzer und Projekt
EXPIRES_S = 2 * 60 * 60
MAX_STORED = 100                       # fertige Exporte je Projekt …
MAX_STORED_BYTES = 10 * 1000 ** 3      # … und ihre Größe zusammen. Eine Stunde WAV in 24 Bit braucht 1 GB.
KEEP_FREE_BYTES = 2 * 1000 ** 3        # so viel bleibt auf der Platte frei
_HEADER_BYTES = 64 * 1024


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
    started: float = Field(allow_inf_nan=False)     # Unix-Zeit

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
    duration: float = Field(ge=0, allow_inf_nan=False)
    bytes: int
    created_at: str
    created_by: str


busy: set[str] = set()          # wird gerade umgewandelt und verfällt so lange nicht


def clean(text: str) -> str:
    """Ohne Steuerzeichen, Schreibrichtungs-Zeichen und halbe Unicode-Zeichen"""
    return " ".join("".join(c if c.isprintable() else " " for c in text).split())


def audio_name(entry: Settings) -> str:
    return f"audio.{entry.format}"


def _open(song_id: str, folder: Folder) -> tuple[BinaryIO, Entry] | None:
    """Klang und Eintrag eines fertigen Exports"""
    entry = read(folder, "export.json", Entry)
    if entry is None or entry.export_id != folder.name:
        return None
    try:
        file = folder.file(audio_name(entry))
    except FileNotFoundError:
        return None
    # Der Ordner sagt, wohin der Export gehört, und die Platte, wie groß er ist.
    return file, entry.model_copy(update={"song_id": song_id, "bytes": os.fstat(file.fileno()).st_size})


def listing(project_id: str) -> list[Entry]:
    """Fertige Exporte, neueste zuerst"""
    found = []
    with songs.LOCK:
        _drop_expired(project_id)
        for place in walk(project_id, unfinished=False):
            if done := _open(place.song_id, place.folder):
                done[0].close()
                found.append(done[1])
    return sorted(found, key=lambda e: (e.created_at, e.export_id), reverse=True)


def finished(project_id: str, export_id: str) -> tuple[BinaryIO, Entry] | None:
    """Fertiger Export. Die Datei ist geprüft und offen, wer sie bekommt, schließt sie."""
    with songs.LOCK:
        place = find(project_id, export_id, unfinished=False)
        return _open(place.song_id, place.folder) if place else None


def _expired(folder: Folder, order: Order | None) -> bool:
    if folder.name in busy:
        return False
    return time.time() - (order.started if order else os.fstat(folder.fileno()).st_mtime) > EXPIRES_S


def _drop_expired(project_id: str) -> None:
    """Auch im Papierkorb: Dort käme sonst niemand mehr an angefangene Exporte heran."""
    for trash in (False, True):
        for place in walk(project_id, unfinished=True, trash=trash):
            if _expired(place.folder, read(place.folder, "order.json", Order)):
                try:
                    place.parent.remove(place.folder.name)
                except OSError:
                    pass          # beim nächsten Mal wieder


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
        try:
            song = base(project_id).sub(order.song_id) if storage.is_valid_id(order.song_id) else None
        except FileNotFoundError:
            song = None
        if song is None or song.size("song.json") is None:
            raise ExportError(404, "song_not_found", "Diesen Song gibt es nicht mehr.")
        _drop_expired(project_id)
        running = [(p.folder, o) for p in walk(project_id, unfinished=True) if (o := read(p.folder, "order.json", Order))]
        own = [d.name for d, o in running if o.created_by == order.created_by]
        if len(own) >= MAX_OPEN:
            raise ExportError(409, "exports_open", f"Es laufen schon {len(own)} Exporte von dir. Bitte warte, bis einer fertig ist, oder brich "
                              "einen ab. Liegen gebliebene verfallen nach 2 Stunden.", export_ids=own)
        _check_stored(project_id, order, [o for _, o in running])
        # Was laufende Exporte noch schreiben werden, ist schon vergeben.
        promised = sum(o.total + o.out_bytes - (d.size("mix.pcm") or 0) for d, o in running)
        if shutil.disk_usage(song.fileno()).free < promised + order.total + order.out_bytes + KEEP_FREE_BYTES:
            raise ExportError(507, "disk_full", f"Auf dem Server ist zu wenig Platz frei. Dieser Export braucht {size_text(order.total + order.out_bytes)}.")
        export_id = storage.new_id()
        try:
            with song.make("exports").make(UNFINISHED).make(export_id) as folder:
                folder.write("order.json", order.model_dump_json().encode())
        except Untrusted as e:
            raise ExportError(409, "export_failed", "Der Ordner für Exporte ist eine Verknüpfung.") from e
    return export_id


def received(folder: Folder, order: Order) -> int:
    """Bytes in ganzen Stücken. Ein halbes am Ende stammt von einem Absturz und wird überschrieben."""
    try:
        with folder.file("mix.pcm") as f:
            size = os.fstat(f.fileno()).st_size
    except Untrusted as e:
        raise not_found() from e
    except FileNotFoundError:
        size = 0
    return size if size == order.total else min(size, order.total) // PART_BYTES * PART_BYTES


def opened(project_id: str, export_id: str, user: str) -> tuple[Folder, Order]:
    """Angefangener Export. Weiterführen kann ihn nur, wer ihn begonnen hat."""
    place = find(project_id, export_id, unfinished=True)
    order = read(place.folder, "order.json", Order) if place else None
    if place is None or order is None or order.created_by != user or _expired(place.folder, order):
        raise not_found()
    return place.folder, order


def delete(project_id: str, export_id: str) -> None:
    with songs.LOCK:
        places = [p for unfinished in (False, True) if (p := find(project_id, export_id, unfinished=unfinished))]
        if not places:
            raise not_found()
        for place in places:
            place.parent.remove(export_id)
