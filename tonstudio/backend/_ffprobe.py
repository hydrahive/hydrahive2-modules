"""ffprobe: prüfen, ob eine Datei wirklich Audio ist, und Dauer/Format lesen.

Aufruf mit Argumentliste (``create_subprocess_exec``), nie über die Shell. Muster wie videoeditor/_ffmpeg.py.
"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
from typing import BinaryIO

from .nofollow import reopen


TIMEOUT_S = 60.0
# Was hinter den Endungen in storage.AUDIO_EXT stecken darf. Nichts davon öffnet andere Dateien, Wiedergabelisten schon.
FORMATS = "mp3,wav,flac,ogg,mov,aac"


def step_back(pid: int) -> None:
    try:
        os.setpriority(os.PRIO_PROCESS, pid, 10)
    except OSError:          # schon wieder beendet
        pass


async def run(*args: str, timeout: float | None = None, files: tuple[BinaryIO, ...] = (),
              background: bool = False) -> tuple[int, bytes]:
    """Startet ein Programm und liefert Rückgabewert und Ausgabe. Dauert es zu lange oder bricht der Aufrufer ab, wird
    es beendet (``TimeoutError``). ``timeout`` in Sekunden, sonst ``TIMEOUT_S``.
    ``files``: offene Dateien, die das Programm erbt (``nofollow.reopen``). ``background``: weniger Vorrang als der Server"""
    proc = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
                                                pass_fds=tuple(f.fileno() for f in files))
    if background:
        step_back(proc.pid)
    try:
        out, _ = await asyncio.wait_for(proc.communicate(), TIMEOUT_S if timeout is None else timeout)
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
    return proc.returncode or 0, out


async def probe_audio(path: Path) -> dict | None:
    """``{"duration", "codec", "sample_rate", "channels"}`` oder ``None``, wenn es kein lesbares Audio ist."""
    return await _probe(str(path))


async def probe_open(file: BinaryIO, format: str) -> dict | None:
    """Wie ``probe_audio`` für eine geöffnete Datei. Das Format steht fest, geraten wird nichts."""
    file.seek(0)
    return await _probe("-f", format, reopen(file), files=(file,))


async def probe_any(file: BinaryIO) -> dict | None:
    """Wie ``probe_open``, wenn nur feststeht, dass es eines der Formate der Bibliothek sein muss (``FORMATS``)"""
    return await _probe("-format_whitelist", FORMATS, reopen(file), files=(file,))


async def _probe(*source: str, files: tuple[BinaryIO, ...] = ()) -> dict | None:
    try:
        code, out = await run("ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", *source, files=files)
    except TimeoutError:
        return None
    if code != 0:
        return None
    try:
        data = json.loads(out.decode("utf-8", "replace"))
    except ValueError:
        return None
    stream = next((s for s in data.get("streams", []) if s.get("codec_type") == "audio"), None)
    if stream is None:
        return None
    try:
        duration = float(data.get("format", {}).get("duration") or stream.get("duration") or 0)
    except (TypeError, ValueError):
        duration = 0.0
    if duration <= 0:
        return None
    return {"duration": round(duration, 3), "codec": stream.get("codec_name"),
            "sample_rate": int(stream.get("sample_rate") or 0), "channels": int(stream.get("channels") or 0)}
