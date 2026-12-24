"""Fertigstellen eines Exports: ffmpeg macht aus den angenommenen Stücken WAV, FLAC oder MP3.

Die Umwandlung läuft als eigener Auftrag weiter, auch wenn die Verbindung abreißt. Wer noch einmal fertigstellt, wartet auf
denselben oder bekommt den fertigen Eintrag."""
from __future__ import annotations

import asyncio
import shutil
from datetime import datetime, timezone
from pathlib import Path

from . import exports, songs, storage
from ._ffprobe import probe_audio, run
from .exports import Entry, ExportError, Order, audio_file

MAX_CONVERTING = 2
_converting = asyncio.Semaphore(MAX_CONVERTING)          # weitere warten
_running: dict[tuple[str, str, str], asyncio.Task[Entry]] = {}


def _command(order: Order, source: Path, target: Path) -> list[str]:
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
    return ["ffmpeg", "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-f", "s24le", "-ar", str(order.sample_rate), "-ac", "2",
            "-i", f"file:{source}", "-map", "0:a:0", "-map_metadata", "-1", *codec, "-metadata", f"title={order.name}",
            "-f", order.format, f"file:{target}"]


def _failed() -> ExportError:
    return ExportError(500, "export_failed", "Die Datei ließ sich nicht umwandeln. Bitte versuch es noch einmal.")


def _prepare(project_id: str, export_id: str, user: str) -> Entry | tuple[Path, Order]:
    with songs.LOCK:
        if done := exports.finished(project_id, export_id):
            return done[1]
        folder, order = exports.opened(project_id, export_id, user)
        got = exports.received(folder, order)
        if got != order.total:
            raise ExportError(409, "parts_missing", "Es fehlen noch Stücke.", next_part=got // exports.PART_BYTES, received_bytes=got)
        shutil.rmtree(folder / "ready", ignore_errors=True)          # Rest eines gescheiterten Versuchs
        (folder / "ready").mkdir()
        exports.busy.add(export_id)
        return folder, order


def _publish(export_id: str, folder: Path, order: Order) -> Entry:
    """Ein Umbenennen macht den Export fertig, vorher sieht ihn niemand."""
    ready = folder / "ready"
    with songs.LOCK:
        if not ready.is_dir():               # gelöscht, oder der Song liegt im Papierkorb
            raise exports.not_found()
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        entry = Entry(**order.model_dump(include=set(exports.Settings.model_fields)), export_id=export_id, song_id=order.song_id,
                      duration=round(order.seconds, 3), bytes=audio_file(ready, order).stat().st_size, created_at=now, created_by=order.created_by)
        storage.write_json(ready / "export.json", entry.model_dump())
        ready.rename(folder.parent.parent / export_id)
        shutil.rmtree(folder, ignore_errors=True)
    return entry


async def _build(project_id: str, export_id: str, user: str) -> Entry:
    state = await asyncio.to_thread(_prepare, project_id, export_id, user)
    if isinstance(state, Entry):
        return state
    folder, order = state
    target = audio_file(folder / "ready", order)
    try:
        async with _converting:
            if not target.parent.is_dir():
                raise exports.not_found()
            try:
                code, _ = await run(*_command(order, folder / "mix.pcm", target), timeout=60 + order.seconds / 5)
            except TimeoutError as e:
                raise _failed() from e
            info = await probe_audio(target) if code == 0 else None
        if info is None or abs(info["duration"] - order.seconds) > 0.2:
            if not folder.is_dir():
                raise exports.not_found()
            raise _failed()
        return await asyncio.to_thread(_publish, export_id, folder, order)
    finally:
        exports.busy.discard(export_id)


async def finish(project_id: str, export_id: str, user: str) -> Entry:
    key = (project_id, export_id, user)
    task = _running.get(key)
    if task is None:
        task = _running[key] = asyncio.create_task(_build(*key))

        def forget(done: asyncio.Task[Entry]) -> None:
            _running.pop(key, None)
            if not done.cancelled():
                done.exception()             # Ist die Verbindung weg, fragt sonst niemand danach.
        task.add_done_callback(forget)
    return await asyncio.shield(task)
