"""Liest die Klänge einer SF2/SF3-Klangbank aus dem Block ``phdr``. Die Klangdaten bleiben ungelesen.

Ein Eintrag hat 38 Byte: Name (20), Programm und Bank (je 16 Bit), Rest unwichtig. Der letzte ist nur das Ende („EOP“).
Das Bank-Feld teilt sich so auf wie im Klangmotor (SpessaSynth): Bit 0–6 Bank, Bit 7 Schlagzeug, Bit 8–14 zweiter
Bank-Regler (CC 32). ``bank`` und ``drums`` passen damit direkt zu ``instrument`` im Song.
"""
from __future__ import annotations

import struct
from functools import lru_cache
from pathlib import Path

_ENTRY = 38
_MAX_PRESETS = 4096


def _text(raw: bytes) -> str:
    """Fremdtext: UTF-8, sonst Latin-1, ohne Steuerzeichen."""
    raw = raw.split(b"\0")[0]
    try:
        s = raw.decode("utf-8")
    except UnicodeDecodeError:
        s = raw.decode("latin-1")
    return "".join(c for c in s if c.isprintable()).strip()


def _phdr(path: Path) -> bytes:
    """Inhalt des Blocks. Die Datei hat die Prüfung beim Hochladen bestanden; ist sie später beschädigt: leer."""
    with path.open("rb") as f:
        f.seek(12)
        while len(head := f.read(8)) == 8:
            name, size = struct.unpack("<4sI", head)
            start = f.tell()
            if name == b"LIST" and f.read(4) == b"pdta":
                name, size = struct.unpack("<4sI", f.read(8).ljust(8, b"\0"))
                return f.read(min(size, _ENTRY * (_MAX_PRESETS + 1))) if name == b"phdr" else b""
            f.seek(start + size)
            # Füllbyte nach ungeraden Blöcken, das viele SF3-Dateien weglassen
            if size % 2 and f.read(1) != b"\0":
                f.seek(start + size)
    return b""


@lru_cache(maxsize=32)
def _read(path: Path, _stamp: tuple[int, int]) -> tuple[dict, ...]:
    data = _phdr(path)
    found: dict[tuple, dict] = {}
    for pos in range(0, len(data) - 2 * _ENTRY + 1, _ENTRY):
        program, bank = struct.unpack_from("<HH", data, pos + 20)
        if program > 127:
            continue
        preset = {"name": _text(data[pos:pos + 20]), "program": program,
                  "bank": (bank & 0x7F) | (bank >> 8 & 0x7F) << 7, "drums": bool(bank & 0x80)}
        found.setdefault((preset["drums"], preset["bank"], program), preset)
    return tuple(found[k] for k in sorted(found))


def presets(path: Path) -> list[dict]:
    """``[{name, bank, program, drums}]``, erst Klänge, dann Schlagzeug, je nach Bank und Programm."""
    st = path.stat()
    return list(_read(path, (st.st_mtime_ns, st.st_size)))
