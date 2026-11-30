"""Eingabebilder prüfen und lesen: PNG/JPEG/WebP, höchstens 20 MB und 8192 Pixel je Seite (Zieldokument 4.2).

Der Pfad geht zuerst durch `paths.resolve_inside`; gelesen wird mit `O_NOFOLLOW` und nur bis zur Größengrenze. Das Format
wird am Inhalt erkannt (nicht an der Endung), Maße liest Pillow nur aus dem Kopf der Datei (kein Dekodieren der Pixel).
"""
from __future__ import annotations

import io
import os
import stat
from dataclasses import dataclass
from pathlib import Path

from .errors import Bild3dError
from .paths import relative_to_workspace, resolve_inside

MAX_BYTES = 20 * 1024 * 1024
MAX_SIDE = 8192
_MAGIC = (
    (b"\x89PNG\r\n\x1a\n", "PNG", "image/png"),
    (b"\xff\xd8\xff", "JPEG", "image/jpeg"),
)


@dataclass(frozen=True)
class ImageData:
    rel: str            # Pfad relativ zum Workspace (für Anzeige und Ergebnis-Namen)
    data: bytes
    fmt: str            # PNG | JPEG | WEBP
    mime: str
    width: int
    height: int


def _bad(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_bad_image", detail)


def read_regular_file(path: Path, max_bytes: int = MAX_BYTES) -> bytes:
    """Datei öffnen ohne Links zu folgen, nur normale Dateien, höchstens `max_bytes` lesen."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    try:
        fd = os.open(path, flags)
    except OSError:
        raise Bild3dError("bild3d_bad_path", "Datei nicht lesbar oder ein Symlink") from None
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode):
            raise Bild3dError("bild3d_bad_path", "keine normale Datei")
        if info.st_size > max_bytes:
            raise _bad(f"größer als {max_bytes // (1024 * 1024)} MB")
        chunks: list[bytes] = []
        left = max_bytes + 1
        while left > 0:
            block = os.read(fd, min(1024 * 1024, left))
            if not block:
                break
            chunks.append(block)
            left -= len(block)
        data = b"".join(chunks)
    finally:
        os.close(fd)
    if len(data) > max_bytes:
        raise _bad(f"größer als {max_bytes // (1024 * 1024)} MB")
    return data


def _kind(data: bytes) -> tuple[str, str]:
    for magic, fmt, mime in _MAGIC:
        if data.startswith(magic):
            return fmt, mime
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP", "image/webp"
    raise _bad("kein PNG, JPEG oder WebP")


def inspect_bytes(data: bytes) -> tuple[str, str, int, int]:
    """(Format, MIME, Breite, Höhe) aus dem Kopf der Datei oder `bild3d_bad_image`."""
    fmt, mime = _kind(data)
    try:
        from PIL import Image

        with Image.open(io.BytesIO(data)) as img:
            actual, (width, height) = img.format, img.size
    except Exception:                                   # noqa: BLE001 – kaputt, Bombe, unbekannt: alles dasselbe
        raise _bad("Datei ist beschädigt oder nicht lesbar") from None
    if actual != fmt:
        raise _bad("Dateikopf und Inhalt passen nicht zusammen")
    if width < 1 or height < 1 or width > MAX_SIDE or height > MAX_SIDE:
        raise _bad(f"{width}×{height} Pixel, erlaubt sind höchstens {MAX_SIDE} je Seite")
    return fmt, mime, width, height


def load_image(workspace: Path, requested: str) -> ImageData:
    """Pfad prüfen, Bild lesen und prüfen."""
    path = resolve_inside(workspace, requested)
    data = read_regular_file(path)
    fmt, mime, width, height = inspect_bytes(data)
    return ImageData(rel=relative_to_workspace(workspace, path), data=data, fmt=fmt, mime=mime, width=width, height=height)
