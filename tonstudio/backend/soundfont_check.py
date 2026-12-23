"""Prüft, ob eine Datei eine vollständige SF2/SF3-Klangbank ist. Liest nur die Blockköpfe, nie die Klangdaten.

    RIFF <Länge> sfbk
      LIST INFO …   LIST sdta (smpl …)   LIST pdta (phdr pbag pmod pgen inst ibag imod igen shdr)

Nach ungeraden Blöcken verlangt RIFF ein Füllbyte. Viele SF3-Dateien lassen es weg (auch FluidR3Mono), beides gilt.
"""
from __future__ import annotations

import os
import struct
from typing import BinaryIO

from .uploads import UploadRejected

_LISTS = [b"INFO", b"sdta", b"pdta"]
# Tabellen der Instrumentenliste mit der Länge eines Eintrags
_PDTA = {b"phdr": 38, b"pbag": 4, b"pmod": 10, b"pgen": 4, b"inst": 22, b"ibag": 4,
         b"imod": 10, b"igen": 4, b"shdr": 46}
_MAX_BLOCKS = 64          # je Ebene; echte Klangbänke haben 3 bzw. 9


def _header(f: BinaryIO, pos: int, end: int) -> tuple[bytes, int]:
    f.seek(pos)
    raw = f.read(8) if pos + 8 <= end else b""
    if len(raw) < 8:
        raise UploadRejected("Die Klangbank ist beschädigt (abgeschnittener Block)")
    return struct.unpack("<4sI", raw)


def _is_id(raw: bytes) -> bool:
    return len(raw) == 4 and all(0x20 <= b < 0x7F for b in raw)


def _blocks(f: BinaryIO, pos: int, end: int) -> list[tuple[bytes, int, int]]:
    """(Kennung, Anfang, Ende) der Blöcke einer Ebene."""
    out = []
    while pos < end:
        if len(out) >= _MAX_BLOCKS:
            raise UploadRejected("Die Klangbank ist ungültig (zu viele Blöcke)")
        name, size = _header(f, pos, end)
        start, stop = pos + 8, pos + 8 + size
        if not _is_id(name) or stop > end:
            raise UploadRejected("Die Klangbank ist beschädigt (Blocklänge passt nicht)")
        out.append((name, start, stop))
        pos = stop
        if size % 2 and pos < end:
            f.seek(pos)
            if not _is_id(f.read(4)):
                pos += 1
    return out


def check(f: BinaryIO) -> None:
    """Wirft ``UploadRejected``, wenn etwas fehlt oder nicht passt."""
    size = f.seek(0, os.SEEK_END)
    f.seek(0)
    head = f.read(12)
    if len(head) < 12 or head[:4] != b"RIFF" or head[8:] != b"sfbk":
        raise UploadRejected("Die Datei ist keine SF2- oder SF3-Klangbank")
    end = 8 + struct.unpack("<I", head[4:8])[0]
    if size not in (end, end + end % 2):
        raise UploadRejected("Die Klangbank ist unvollständig oder beschädigt (Länge passt nicht)")
    lists = {}
    for name, start, stop in _blocks(f, 12, end):
        if name == b"LIST" and stop - start >= 4:
            f.seek(start)
            lists.setdefault(f.read(4), (start + 4, stop))
    missing = [n.decode() for n in _LISTS if n not in lists]
    if missing:
        raise UploadRejected(f"In der Klangbank fehlt der Block {', '.join(missing)}")
    if [n for n in lists if n in _LISTS] != _LISTS:
        raise UploadRejected("Die Klangbank ist ungültig (Blöcke in falscher Reihenfolge)")
    if [b[0] for b in _blocks(f, *lists[b"sdta"])][:1] != [b"smpl"]:
        raise UploadRejected("In der Klangbank fehlen die Klangdaten (Block smpl)")
    tables = _blocks(f, *lists[b"pdta"])
    if [b[0] for b in tables] != list(_PDTA):
        raise UploadRejected("Die Instrumentenliste der Klangbank ist unvollständig (Block pdta)")
    if any((stop - start) % _PDTA[name] for name, start, stop in tables):
        raise UploadRejected("Die Instrumentenliste der Klangbank ist beschädigt (Block pdta)")
    # Jede Tabelle endet mit einem Abschluss-Eintrag. Einer allein heißt: leer.
    if any(stop - start < 2 * _PDTA[name] for name, start, stop in tables if name in (b"phdr", b"inst", b"shdr")):
        raise UploadRejected("Die Klangbank enthält keine Instrumente")
