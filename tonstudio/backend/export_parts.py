"""Stücke eines Exports annehmen. Jedes landet zuerst in einer eigenen Datei und kommt erst vollständig an die Rohdaten:
Reißt die Verbindung ab, bleibt der Export, wie er war."""
from __future__ import annotations

import errno
import shutil
from collections.abc import AsyncIterator
from typing import BinaryIO, NamedTuple

from starlette.concurrency import run_in_threadpool

from . import songs
from .exports import PART_BYTES, ExportError, Order, not_found, opened, received
from .nofollow import Folder

_WRITE_BYTES = 1024 * 1024


class Goal(NamedTuple):
    """Wohin ein Stück gehört: Export, Nutzer, Art der Bestellung und welche ihrer Dateien"""
    project_id: str
    export_id: str
    user: str
    kind: type[Order] = Order
    file: int = 0

    def open(self) -> tuple[Folder, Order, str, int]:
        """Ordner, Bestellung, Name der Rohdaten und bisher empfangene Bytes"""
        folder, order = opened(self.project_id, self.export_id, self.user, self.kind)
        names = order.raw_names
        if self.file >= len(names):
            raise ExportError(422, "part_unknown", f"Dieses Paket hat nur {len(names)} Dateien.", files=len(names))
        return folder, order, names[self.file], received(folder, order, names[self.file])

    def gone(self) -> ExportError:
        return not_found()


def _expected(goal: Goal, n: int) -> tuple[int, int, Folder]:
    """Größe dieses Stücks, bisher empfangene Bytes und Ordner. Schon bekannte Stücke sind erlaubt."""
    with songs.LOCK:
        folder, order, _, done = goal.open()
    parts = -(-order.file_bytes // PART_BYTES)
    if n >= parts:
        raise ExportError(422, "part_unknown", f"Angekündigt sind nur {parts} Stücke.", parts=parts)
    if n * PART_BYTES > done:
        raise ExportError(409, "part_order", "Es fehlt ein früheres Stück.", next_part=done // PART_BYTES)
    return min(PART_BYTES, order.file_bytes - n * PART_BYTES), done, folder


def _append(goal: Goal, n: int, part: BinaryIO, size: int) -> int:
    with songs.LOCK:
        folder, order, name, done = goal.open()
        if done > n * PART_BYTES or done == order.file_bytes:
            return done                      # dieselbe Anfrage kam zweimal
        if done < n * PART_BYTES:
            raise ExportError(409, "part_order", "Es fehlt ein früheres Stück.", next_part=done // PART_BYTES)
        try:
            raw = folder.file(name, write=True)
        except FileNotFoundError:
            if done:
                raise
            raw = folder.new_file(name)          # scheitert, wenn dort etwas Fremdes liegt
        with raw:
            raw.truncate(done)
            raw.seek(done)
            part.seek(0)
            try:
                shutil.copyfileobj(part, raw, _WRITE_BYTES)
                raw.flush()
            except OSError:
                raw.truncate(done)
                raise
        return done + size


async def add_part(goal: Goal, n: int, announced: str, body: AsyncIterator[bytes]) -> int:
    """Liest höchstens so viel, wie das Stück groß sein darf. ``announced``: Kopfzeile Content-Length. Liefert die empfangenen Bytes."""
    size, done, folder = await run_in_threadpool(_expected, goal, n)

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
            return await run_in_threadpool(_append, goal, n, part, size)
    except FileNotFoundError as e:           # inzwischen gelöscht, im Papierkorb oder vertauscht
        raise goal.gone() from e
    except OSError as e:
        if e.errno in (errno.ENOSPC, errno.EDQUOT):
            raise ExportError(507, "disk_full", "Auf dem Server ist kein Platz mehr frei.") from e
        raise
