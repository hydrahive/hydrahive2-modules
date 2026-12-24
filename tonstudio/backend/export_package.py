"""Export-Paket (SPEC.md §5.3): Mix, Einzelspuren, MIDI, Liedtext und Marken in einem ZIP.

Umgewandelt wird eine Datei nach der anderen. Sobald eine im ZIP ist, verschwinden ihre Rohdaten, sonst bräuchte ein Paket auf
der Platte fast doppelt so viel Platz. Scheitert es danach, fehlen sie: Dann meldet das Fertigstellen ``parts_missing``."""
from __future__ import annotations

import asyncio
import errno
import json
import shutil
import time
import zipfile
from collections.abc import AsyncIterator
from typing import BinaryIO

from starlette.concurrency import run_in_threadpool

from . import export_convert, exports, scores, songs
from .export_convert import Job, convert, failed, publish, slot
from .export_orders import Package, safe_name
from .exports import Entry, ExportError
from .nofollow import Folder, Untrusted
from .uploads import UploadRejected

SCORE = "score.mid"
_COPY_BYTES = 1024 * 1024


def paths(order: Package) -> list[str]:
    """Wo jede Datei im ZIP liegt. Die Nummer hält die Reihenfolge der Spuren und macht gleiche Namen verschieden."""
    out, n = [], 0
    for file in order.files:
        if file.kind == "mix":
            out.append(f"mix.{order.audio}")
            continue
        n += 1
        out.append(f"stems/{f'{n:02d} {safe_name(file.name, 80)}'.strip()}.{order.audio}")
    return out


def _json(data: dict) -> bytes:
    return (json.dumps(data, ensure_ascii=False, indent=2) + "\n").encode()


def _texts(order: Package, score: bool) -> dict[str, bytes]:
    """Alles außer Klang und Noten"""
    sections = [s.model_dump() for s in order.sections]
    files = [{"path": path, **file.model_dump()} for path, file in zip(paths(order), order.files, strict=True)]
    files += [{"path": path, "kind": kind} for path, kind, there in
              ((SCORE, "score", score), ("lyrics.md", "lyrics", order.lyrics), ("markers.json", "markers", True)) if there]
    out = {
        "manifest.json": _json({
            "format": "hydrahive.song-export", "format_version": 1, "title": order.name, "song_id": order.song_id,
            "song_version": order.song_version, "bpm": order.bpm, "key": order.key, "duration": round(order.seconds, 6),
            "loudness": order.loudness, "sample_rate": order.sample_rate, "bits": order.bits, "files": files, "sections": sections,
            "lyrics_version": None}),          # der Liedtext eines Songs hat noch keine eigene Version
        "markers.json": _json({"format": "hydrahive.song-markers", "format_version": 1, "markers": sections}),
    }
    if order.lyrics:
        out["lyrics.md"] = order.lyrics.encode()
    return out


def _entry(path: str, size: int, *, pack: bool) -> zipfile.ZipInfo:
    info = zipfile.ZipInfo(path, time.localtime()[:6])
    info.file_size = size                      # danach richtet sich, ob der Eintrag über 4 GB fassen muss
    info.external_attr = 0o644 << 16
    info.compress_type = zipfile.ZIP_DEFLATED if pack else zipfile.ZIP_STORED
    return info


def _store(archive: zipfile.ZipFile, path: str, source: BinaryIO, *, pack: bool = False) -> None:
    size = source.seek(0, 2)
    source.seek(0)
    with archive.open(_entry(path, size, pack=pack), "w") as out:
        shutil.copyfileobj(source, out, _COPY_BYTES)


def _store_extras(archive: zipfile.ZipFile, job: Job) -> None:
    try:
        score = job.folder.file(SCORE)
    except Untrusted as e:
        raise failed() from e
    except FileNotFoundError:
        score = None
    if score:
        with score:
            if score.seek(0, 2) > scores.MAX_BYTES:          # im Workspace vertauscht
                raise failed()
            try:
                scores.check(score)
            except UploadRejected as e:
                raise failed() from e
            _store(archive, SCORE, score, pack=True)
    for path, data in _texts(job.order, score is not None).items():
        archive.writestr(_entry(path, len(data), pack=True), data)


def _drop(job: Job, name: str) -> None:
    with songs.LOCK:
        try:
            job.folder.remove(name)
        except FileNotFoundError:
            pass


async def _fill(job: Job) -> None:
    order = job.order
    # Texte und Noten zuerst: Stimmt damit etwas nicht, sind noch alle Rohdaten da.
    with zipfile.ZipFile(job.target, "w") as archive:
        await asyncio.to_thread(_store_extras, archive, job)
        for i, (raw, path) in enumerate(zip(order.raw_names, paths(order), strict=True)):
            async with slot():          # je Datei, damit einzelne Exporte dazwischen drankommen
                if job.deleted():
                    raise exports.not_found()
                with job.folder.file(raw, size=order.file_bytes) as source, job.ready.scratch() as made:
                    await convert(order.single(i), source, made)
                    await asyncio.to_thread(_store, archive, path, made)
            await asyncio.to_thread(_drop, job, raw)
    job.target.flush()


async def _build(project_id: str, export_id: str, user: str) -> Entry:
    job = await asyncio.to_thread(export_convert.prepare, project_id, export_id, user, Package)
    if isinstance(job, Entry):
        return job
    try:
        try:
            await _fill(job)
        except (ExportError, OSError) as e:
            if job.deleted():
                raise exports.not_found() from e
            if isinstance(e, ExportError):
                raise
            if e.errno in (errno.ENOSPC, errno.EDQUOT):
                raise ExportError(507, "disk_full", "Auf dem Server ist kein Platz mehr frei.") from e
            raise failed() from e
        return await asyncio.to_thread(publish, project_id, export_id, job)
    finally:
        exports.busy.discard(export_id)
        job.close()


async def finish(project_id: str, export_id: str, user: str) -> Entry:
    return await export_convert.finish(project_id, export_id, user, _build)


async def put_score(project_id: str, export_id: str, user: str, body: AsyncIterator[bytes]) -> int:
    """Der Song als MIDI-Datei. Eine zweite ersetzt die erste. Liefert ihre Größe."""
    folder, _ = await run_in_threadpool(_opened, project_id, export_id, user)
    try:
        with folder, folder.scratch() as part:
            size = 0
            async for chunk in body:
                size += len(chunk)
                if size > scores.MAX_BYTES:
                    raise ExportError(413, "score_rejected", "Die MIDI-Datei ist zu groß.")
                await run_in_threadpool(part.write, chunk)
            await run_in_threadpool(_keep_score, project_id, export_id, user, part)
            return size
    except FileNotFoundError as e:           # inzwischen gelöscht, im Papierkorb oder vertauscht
        raise exports.not_found() from e
    except OSError as e:
        if e.errno in (errno.ENOSPC, errno.EDQUOT):
            raise ExportError(507, "disk_full", "Auf dem Server ist kein Platz mehr frei.") from e
        raise


def _opened(project_id: str, export_id: str, user: str) -> tuple[Folder, Package]:
    with songs.LOCK:
        return exports.opened(project_id, export_id, user, Package)


def _keep_score(project_id: str, export_id: str, user: str, part: BinaryIO) -> None:
    try:
        scores.check(part)
    except UploadRejected as e:
        raise ExportError(422, "score_rejected", str(e)) from e
    part.seek(0)
    with songs.LOCK:
        folder, _ = _opened(project_id, export_id, user)
        if export_id in exports.busy:
            raise ExportError(409, "export_busy", "Das Paket wird schon gepackt.")
        if folder.size(SCORE) is not None or SCORE in folder.names():
            folder.remove(SCORE)
        with folder.new_file(SCORE) as out:
            shutil.copyfileobj(part, out, _COPY_BYTES)
