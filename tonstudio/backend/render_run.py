"""Songs ohne Browser in Ton umrechnen: startet das Render-Programm (``render/render.mjs``, gebaut aus frontend/render/).

Das Programm bekommt den Auftrag über stdin und alle Dateien schon geöffnet, seine Umgebung ist leer. Es antwortet mit einer Zeile
JSON. Seine Fehlerausgabe kann Texte und Pfade enthalten und geht nur ins Protokoll des Servers."""
from __future__ import annotations

import asyncio
import json
import logging
import os
import shutil
from collections.abc import Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

try:
    import resource
except ImportError:          # Windows
    resource = None

logger = logging.getLogger(__name__)
_MODULE = Path(__file__).resolve().parents[1]
PROGRAM = _MODULE / "backend" / "render" / "render.mjs"
WORKLETS = {
    "synth": _MODULE / "frontend" / "vendor" / "spessasynth" / "lib" / "spessasynth_processor.min.js",
    "dynamics": _MODULE / "frontend" / "engine" / "dynamics.worklet.js",
    "stretch": _MODULE / "frontend" / "vendor" / "signalsmith" / "SignalsmithStretch.js",
}
SAMPLE_RATE = 48000
# Gemessen: 8:34 Minuten mit 35 Spuren in 19 s und 740 MB. Klänge dürfen dazu höchstens 1 GB belegen (render/program.ts).
TIMEOUT_S = 300.0
MAX_HEAP_MB = 1024
MAX_MEMORY = 3 * 1024 ** 3


class RenderFailed(RuntimeError):
    """``code`` und ``at`` wie in frontend/render/renderError.ts, dazu ``unavailable`` und ``timeout``. Beides ohne Fremdtext."""
    def __init__(self, code: str, at: str = "") -> None:
        super().__init__(f"{code} ({at})" if at else code)
        self.code, self.at = code, at


@dataclass(frozen=True)
class Sound:
    """Entpackt als f32le in ``SAMPLE_RATE``"""
    file: BinaryIO
    frames: int
    channels: int


@dataclass(frozen=True)
class Rendered:
    seconds: float
    peak: float          # 1 ist Vollaussteuerung, der Mix darf darüber liegen.
    silent: bool


def _order(song: dict, proposal: dict | None, span: tuple[int, int] | None, banks: Mapping[str, BinaryIO],
           sounds: Mapping[str, Sound], output: BinaryIO) -> bytes:
    return json.dumps({
        "song": song, "proposal": proposal, "range": {"from_tick": span[0], "to_tick": span[1]} if span else "song",
        "sampleRate": SAMPLE_RATE, "output": output.fileno(), "banks": {k: f.fileno() for k, f in banks.items()},
        "sounds": {k: {"fd": s.file.fileno(), "frames": s.frames, "channels": s.channels} for k, s in sounds.items()},
        "worklets": {k: str(p) for k, p in WORKLETS.items()}}).encode()


def _restrain(pid: int) -> None:
    """Weniger Vorrang als der Server und eine Obergrenze für den Speicher. Letztere gibt es nur unter Linux."""
    try:
        os.setpriority(os.PRIO_PROCESS, pid, 10)
        if resource is not None and hasattr(resource, "prlimit"):
            resource.prlimit(pid, resource.RLIMIT_DATA, (MAX_MEMORY, MAX_MEMORY))
    except (OSError, ValueError):          # schon wieder beendet
        pass


async def _start(order: bytes, files: tuple[BinaryIO, ...]) -> tuple[bytes, bytes]:
    node = shutil.which("node")
    if node is None or not all(p.is_file() for p in (PROGRAM, *WORKLETS.values())):
        raise RenderFailed("unavailable")
    try:
        proc = await asyncio.create_subprocess_exec(
            node, f"--max-old-space-size={MAX_HEAP_MB}", str(PROGRAM), env={}, pass_fds=tuple(f.fileno() for f in files),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    except OSError as e:
        raise RenderFailed("unavailable") from e
    try:
        _restrain(proc.pid)
        return await asyncio.wait_for(proc.communicate(order), TIMEOUT_S)
    except TimeoutError as e:
        raise RenderFailed("timeout") from e
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()


async def render(song: dict, output: BinaryIO, *, proposal: dict | None, span: tuple[int, int] | None,
                 banks: Mapping[str, BinaryIO], sounds: Mapping[str, Sound]) -> Rendered:
    """Schreibt den Song stereo als f32le nach ``output``. ``span``: Ticks von, bis; ohne kommt der ganze Song mit Ausklang."""
    order = await asyncio.to_thread(_order, song, proposal, span, banks, sounds, output)
    out, errors = await _start(order, (output, *banks.values(), *(s.file for s in sounds.values())))
    try:
        answer = json.loads(out)
        if answer["ok"] is True:
            return Rendered(float(answer["seconds"]), float(answer["peak"]), answer["silent"] is True)
        failed = RenderFailed(str(answer["error"]), str(answer.get("at") or ""))
    except (ValueError, KeyError, TypeError):          # abgestürzt, etwa an der Speichergrenze
        failed = RenderFailed("render_failed")
    logger.warning("Tonstudio-Render gescheitert: %s; %s", failed, errors.decode("utf-8", "replace")[:1500])
    raise failed
