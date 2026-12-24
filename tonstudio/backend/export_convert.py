"""Fertigstellen eines Exports: ffmpeg macht aus den angenommenen Stücken WAV, FLAC oder MP3.

Die Umwandlung läuft als eigener Auftrag weiter, auch wenn die Verbindung abreißt. Wer noch einmal fertigstellt, wartet auf
denselben oder bekommt den fertigen Eintrag. ffmpeg liest und schreibt geöffnete Dateien: Wer im Workspace währenddessen etwas
vertauscht, erreicht damit weder die Umwandlung noch eine fremde Datei."""
from __future__ import annotations

import asyncio
import os
from collections.abc import Callable, Coroutine
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, BinaryIO

from . import exports, songs
from ._ffprobe import probe_open, run
from .export_places import find
from .exports import Entry, ExportError, Order, audio_name
from .nofollow import Folder, reopen, same

MAX_CONVERTING = 2
_converting = asyncio.Semaphore(MAX_CONVERTING)          # weitere warten
_running: dict[tuple, asyncio.Task[Any]] = {}


@dataclass
class Job:
    order: Order
    folder: Folder
    ready: Folder
    target: BinaryIO
    source: BinaryIO | None = None          # ein Paket öffnet seine Rohdaten der Reihe nach

    def deleted(self) -> bool:
        return os.fstat(self.target.fileno()).st_nlink == 0

    def close(self) -> None:
        for x in (self.source, self.target, self.ready, self.folder):
            if x is not None:
                x.close()


def _command(order: Order, source: BinaryIO, target: BinaryIO) -> list[str]:
    """Format, Rate und Kanäle der Eingabe stehen fest, ffmpeg rät nichts."""
    if order.format == "mp3":
        codec = ["-c:a", "libmp3lame", "-b:a", f"{order.bitrate}k", "-id3v2_version", "3"]
    else:
        wav = order.format == "wav"
        codec = ["-c:a", ("pcm_s24le" if order.bits == 24 else "pcm_s16le") if wav else "flac"]
        if order.bits == 16:
            codec += ["-af", "aresample=out_sample_fmt=s16:dither_method=triangular"]
        elif not wav:
            codec += ["-sample_fmt", "s32", "-bits_per_raw_sample", "24"]
    return ["ffmpeg", "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-f", "s24le", "-ar", str(order.sample_rate),
            "-ac", str(order.frame_bytes // 3), "-i", f"file:{reopen(source)}", "-map", "0:a:0", "-map_metadata", "-1", *codec, "-metadata", f"title={exports.clean(order.name)}",
            "-f", order.format, f"file:{reopen(target)}"]


def failed() -> ExportError:
    return ExportError(500, "export_failed", "Die Datei ließ sich nicht umwandeln. Bitte versuch es noch einmal.")


def make_ready(folder: Folder, name: str) -> tuple[Folder, BinaryIO]:
    """Ordner für das Ergebnis und darin die leere Zieldatei"""
    try:
        if "ready" in folder.names():
            folder.remove("ready")          # Rest eines gescheiterten Versuchs
        ready = folder.make("ready")
        return ready, ready.new_file(name)
    except OSError as e:
        raise failed() from e


def prepare(project_id: str, export_id: str, user: str, kind: type[Order] = Order) -> Entry | Job:
    """Alles da? Dann steht danach die leere Zieldatei bereit."""
    with songs.LOCK:
        if done := exports.finished(project_id, export_id):
            done[0].close()
            return done[1]
        folder, order = exports.opened(project_id, export_id, user, kind)
        for i, name in enumerate(order.raw_names):
            got = exports.received(folder, order, name)
            if got != order.file_bytes:
                raise ExportError(409, "parts_missing", "Es fehlen noch Stücke.", file=i, next_part=got // exports.PART_BYTES, received_bytes=got)
        try:
            source = folder.file("mix.pcm", size=order.total) if kind is Order else None
        except FileNotFoundError as e:
            raise exports.not_found() from e
        ready, target = make_ready(folder, audio_name(order))
        exports.busy.add(export_id)
        return Job(order, folder, ready, target, source)


def _is(parent: Folder, name: str, folder: Folder) -> bool:
    try:
        with parent.sub(name) as found:
            return same(found, folder)
    except FileNotFoundError:
        return False


def publish(project_id: str, export_id: str, job: Job) -> Entry:
    """Ein Umbenennen macht den Export fertig, vorher sieht ihn niemand. Sichtbar wird nur, was ffmpeg geschrieben hat."""
    order = job.order
    with songs.LOCK:
        place = find(project_id, export_id, unfinished=True)
        if place is None or not same(place.folder, job.folder):          # gelöscht, oder der Song liegt im Papierkorb
            raise exports.not_found()
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        entry = Entry(**order.model_dump(include=set(exports.Settings.model_fields)), export_id=export_id, song_id=place.song_id,
                      duration=round(order.seconds, 3), bytes=os.fstat(job.target.fileno()).st_size, created_at=now, created_by=order.created_by)
        try:
            with job.ready.file(audio_name(order)) as written:
                if not same(written, job.target):
                    raise failed()
            job.ready.write("export.json", entry.model_dump_json().encode())
            if not _is(place.folder, "ready", job.ready):
                raise failed()
            os.rename("ready", export_id, src_dir_fd=place.folder.fileno(), dst_dir_fd=place.shelf.fileno())
            if not _is(place.shelf, export_id, job.ready):          # genau dazwischen vertauscht
                place.shelf.remove(export_id)
                raise failed()
        except OSError as e:
            raise failed() from e
        try:
            place.parent.remove(export_id)
        except OSError:
            pass                                 # verfällt sonst nach zwei Stunden
    return entry


async def convert(order: Order, source: BinaryIO, target: BinaryIO) -> None:
    """Wandelt eine Datei um und misst nach, ob sie ganz ist."""
    try:
        code, _ = await run(*_command(order, source, target), timeout=60 + order.seconds / 5, files=(source, target))
    except TimeoutError as e:
        raise failed() from e
    info = await probe_open(target, order.format) if code == 0 else None
    if info is None or abs(info["duration"] - order.seconds) > 0.2:
        raise failed()


def slot() -> asyncio.Semaphore:
    """Einer der Plätze zum Umwandeln, für einzelne Exporte und Pakete gemeinsam"""
    return _converting


async def complete[T](project_id: str, export_id: str, job: Job, publish: Callable[[str, str, Job], T], gone: Callable[[], ExportError]) -> T:
    """Wandelt die eine Datei des Auftrags um und veröffentlicht sie. ``gone``: Fehler, wenn er inzwischen gelöscht ist."""
    try:
        async with slot():
            if job.deleted():
                raise gone()
            try:
                await convert(job.order, job.source, job.target)
            except ExportError as e:
                raise (gone() if job.deleted() else e) from e
        return await asyncio.to_thread(publish, project_id, export_id, job)
    finally:
        exports.busy.discard(export_id)
        job.close()


async def _build(project_id: str, export_id: str, user: str) -> Entry:
    job = await asyncio.to_thread(prepare, project_id, export_id, user)
    return job if isinstance(job, Entry) else await complete(project_id, export_id, job, publish, exports.not_found)


async def finish[T](project_id: str, export_id: str, user: str, build: Callable[[str, str, str], Coroutine[Any, Any, T]] = _build) -> T:
    key = (build, project_id, export_id, user)
    task = _running.get(key)
    if task is None:
        task = _running[key] = asyncio.create_task(build(project_id, export_id, user))

        def forget(done: asyncio.Task[Any]) -> None:
            _running.pop(key, None)
            if not done.cancelled():
                done.exception()             # Ist die Verbindung weg, fragt sonst niemand danach.
        task.add_done_callback(forget)
    return await asyncio.shield(task)
