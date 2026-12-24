"""Fertigstellen einer Aufnahme: aus den angenommenen Stücken wird wertgleich FLAC mit 24 Bit. Umgewandelt wird wie bei den
Exporten (export_convert.py): Die Arbeit läuft weiter, wenn die Verbindung abreißt, und wer noch einmal fragt, bekommt dasselbe."""
from __future__ import annotations

import asyncio
import os
from datetime import datetime, timezone

from . import export_convert, exports, recordings, songs
from .export_convert import Job, complete, failed, make_ready
from .exports import ExportError
from .nofollow import same
from .recording_parts import RAW, RecordingGoal, find
from .recordings import Recording, audio_name, not_found, rel_of

_MADE = "audio.flac"


def _answer(recording_id: str, info: Recording) -> dict:
    return {"source_rel": rel_of(recording_id), "name": info.name, "duration": info.duration}


def _finished(project_id: str, recording_id: str) -> dict | None:
    if not recordings.exists(project_id, rel_of(recording_id)):
        return None
    with recordings.shelf(project_id) as own:
        info = recordings.describe(own, recording_id)
    return _answer(recording_id, info) if info else None


def _prepare(project_id: str, recording_id: str, user: str) -> dict | Job:
    with songs.LOCK:
        if done := _finished(project_id, recording_id):
            return done
        folder, order, _, got = RecordingGoal(project_id, recording_id, user).open()
        if got != order.file_bytes:
            raise ExportError(409, "parts_missing", "Es fehlen noch Stücke.", next_part=got // exports.PART_BYTES, received_bytes=got)
        try:
            source = folder.file(RAW, size=order.file_bytes)
        except FileNotFoundError as e:
            raise not_found() from e
        ready, target = make_ready(folder, _MADE)
        exports.busy.add(recording_id)
        return Job(order, folder, ready, target, source)


def _publish(project_id: str, recording_id: str, job: Job) -> dict:
    """Erst die Begleitdatei, dann in einem Schritt der Klang: Ohne ihn gibt es die Aufnahme noch nicht."""
    order, name = job.order, audio_name(recording_id)
    with songs.LOCK:
        place = find(project_id, recording_id)
        if place is None or not same(place.folder, job.folder):          # inzwischen abgebrochen
            raise not_found()
        now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        info = Recording(name=order.name, duration=round(order.seconds, 3), channels=order.channels, sample_rate=order.sample_rate,
                         created_at=now, created_by=order.created_by)
        own, meta = place.own, f"{recording_id}.json"
        try:
            with job.ready.file(_MADE) as made:
                if not same(made, job.target):
                    raise failed()
            if meta in own.names():
                own.remove(meta)          # Rest eines gescheiterten Versuchs
            own.write(meta, info.model_dump_json().encode())
            os.rename(_MADE, name, src_dir_fd=job.ready.fileno(), dst_dir_fd=own.fileno())
            with own.file(name) as moved:
                genuine = same(moved, job.target)
            if not genuine:          # genau dazwischen vertauscht
                own.remove(name)
                raise failed()
        except OSError as e:
            raise failed() from e
        try:
            place.parent.remove(recording_id)
        except OSError:
            pass                                 # verfällt sonst nach zwei Stunden
    return _answer(recording_id, info)


async def _build(project_id: str, recording_id: str, user: str) -> dict:
    job = await asyncio.to_thread(_prepare, project_id, recording_id, user)
    return job if isinstance(job, dict) else await complete(project_id, recording_id, job, _publish, not_found)


async def finish(project_id: str, recording_id: str, user: str) -> dict:
    return await export_convert.finish(project_id, recording_id, user, _build)
