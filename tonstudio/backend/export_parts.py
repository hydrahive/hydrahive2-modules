"""Stücke eines Exports annehmen. Jedes landet zuerst in einer eigenen Datei und kommt erst vollständig an ``mix.pcm``:
Reißt die Verbindung ab, bleibt der Export, wie er war."""
from __future__ import annotations

import errno
import shutil
from collections.abc import AsyncIterator
from typing import BinaryIO

from starlette.concurrency import run_in_threadpool

from . import songs
from .exports import PART_BYTES, ExportError, not_found, opened, received
from .nofollow import Folder

_WRITE_BYTES = 1024 * 1024


def _expected(project_id: str, export_id: str, user: str, n: int) -> tuple[int, int, Folder]:
    """Größe dieses Stücks, bisher empfangene Bytes und Ordner. Schon bekannte Stücke sind erlaubt."""
    with songs.LOCK:
        folder, order = opened(project_id, export_id, user)
        done = received(folder, order)
    parts = -(-order.total // PART_BYTES)
    if n >= parts:
        raise ExportError(422, "part_unknown", f"Dieser Export hat nur {parts} Stücke.", parts=parts)
    if n * PART_BYTES > done:
        raise ExportError(409, "part_order", "Es fehlt ein früheres Stück.", next_part=done // PART_BYTES)
    return min(PART_BYTES, order.total - n * PART_BYTES), done, folder


def _append(project_id: str, export_id: str, user: str, n: int, part: BinaryIO, size: int) -> int:
    with songs.LOCK:
        folder, order = opened(project_id, export_id, user)
        done = received(folder, order)
        if done > n * PART_BYTES or done == order.total:
            return done                      # dieselbe Anfrage kam zweimal
        if done < n * PART_BYTES:
            raise ExportError(409, "part_order", "Es fehlt ein früheres Stück.", next_part=done // PART_BYTES)
        try:
            mix = folder.file("mix.pcm", write=True)
        except FileNotFoundError:
            if done:
                raise
            mix = folder.new_file("mix.pcm")          # scheitert, wenn dort etwas Fremdes liegt
        with mix:
            mix.truncate(done)
            mix.seek(done)
            part.seek(0)
            try:
                shutil.copyfileobj(part, mix, _WRITE_BYTES)
                mix.flush()
            except OSError:
                mix.truncate(done)
                raise
        return done + size


async def add_part(project_id: str, export_id: str, user: str, n: int, announced: str, body: AsyncIterator[bytes]) -> int:
    """Liest höchstens so viel, wie das Stück groß sein darf. ``announced``: Kopfzeile Content-Length. Liefert die empfangenen Bytes."""
    size, done, folder = await run_in_threadpool(_expected, project_id, export_id, user, n)

    def too_large() -> ExportError:
        return ExportError(413, "part_too_large", f"Stück {n} ist zu groß.", expected_bytes=size)

    if announced.isdecimal() and int(announced) > size:
        raise too_large()
    known = n * PART_BYTES < done          # wird gelesen und gezählt, aber nicht geschrieben
    got = 0
    try:
        with folder, folder.scratch() as part:
            waiting = bytearray()
            async for chunk in body:
                got += len(chunk)
                if got > size:
                    raise too_large()
                if known:
                    continue
                waiting += chunk
                if len(waiting) >= _WRITE_BYTES:
                    await run_in_threadpool(part.write, waiting)
                    waiting = bytearray()
            if got != size:
                raise ExportError(422, "part_too_small", f"Stück {n} ist unvollständig.", expected_bytes=size)
            if known:
                return done
            await run_in_threadpool(part.write, waiting)
            return await run_in_threadpool(_append, project_id, export_id, user, n, part, size)
    except FileNotFoundError as e:           # inzwischen gelöscht, im Papierkorb oder vertauscht
        raise not_found() from e
    except OSError as e:
        if e.errno in (errno.ENOSPC, errno.EDQUOT):
            raise ExportError(507, "disk_full", "Auf dem Server ist kein Platz mehr frei.") from e
        raise
