"""Hochgeladene Bilder sicher in `paths.uploads_dir` ablegen (Route `POST .../jobs`, multipart).

Der Name ist nie der Original-Name: eine `uuid` plus die erlaubte Endung (aus dem geprüften Format, nicht aus dem
Original), der bereinigte Original-Name ist nur ein Anhang zur besseren Lesbarkeit. Angelegt wird mit `O_EXCL`
(nie über eine vorhandene Datei, nie durch einen Link), die Größe wird WÄHREND des Schreibens begrenzt – ein
Formular mit falscher oder fehlender `Content-Length` darf trotzdem nicht mehr als `MAX_UPLOAD_BYTES` auf die Platte
bringen. Scheitert irgendein Schritt danach (Bildprüfung, Auftrag anlegen), löscht die Route die Datei wieder
(`remove_upload`).
"""
from __future__ import annotations

import os
import re
import uuid
from pathlib import Path

from fastapi import UploadFile

from .errors import Bild3dError
from .images import MAX_BYTES as MAX_UPLOAD_BYTES
from .paths import uploads_dir

_NAME = re.compile(r"[^a-z0-9_-]+")
_EXT = {"PNG": ".png", "JPEG": ".jpg", "WEBP": ".webp"}
_CHUNK = 1024 * 1024


def _bad(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_bad_image", detail)


def _safe_stem(filename: str | None) -> str:
    """Bereinigter Original-Name (nur a-z0-9_-, höchstens 40 Zeichen) – nie der eigentliche Dateiname."""
    stem = Path(filename or "").stem.lower()
    cleaned = _NAME.sub("-", stem).strip("-_")[:40].strip("-_")
    return cleaned


def unique_name(filename: str | None, fmt: str) -> str:
    """`<uuid><ext>` oder `<uuid>-<bereinigter-name><ext>`, wobei `ext` aus dem geprüften Format stammt."""
    ext = _EXT.get(fmt)
    if ext is None:
        raise _bad("kein PNG, JPEG oder WebP")
    stem = _safe_stem(filename)
    base = uuid.uuid4().hex
    return f"{base}-{stem}{ext}" if stem else f"{base}{ext}"


async def save_streaming(file: UploadFile, workspace: Path, *, max_bytes: int = MAX_UPLOAD_BYTES) -> tuple[Path, bytes]:
    """Hochgeladene Datei (ohne Zwischenformat) nach `uploads_dir` schreiben; Größe wird beim Schreiben begrenzt.

    Gibt den Zielpfad UND die gelesenen Bytes zurück (für die Bildprüfung; kein zweites Lesen von der Platte).
    Scheitert die Prüfung (Format, Größe), bleibt die Datei stehen – die Route räumt sie über `remove_upload` auf.
    """
    directory = uploads_dir(workspace)
    # Vorläufiger Name nur zum Anlegen; Endung kommt erst nach der Formatprüfung – darum erst ohne, dann umbenennen.
    tmp_name = f"{uuid.uuid4().hex}.part"
    target = directory / tmp_name
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(target, flags, 0o644)
    except OSError:
        raise Bild3dError("bild3d_post_failed", "uploads nicht beschreibbar") from None
    chunks: list[bytes] = []
    total = 0
    try:
        with os.fdopen(fd, "wb") as handle:
            while True:
                chunk = await file.read(_CHUNK)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise _bad(f"größer als {max_bytes // (1024 * 1024)} MB")
                handle.write(chunk)
                chunks.append(chunk)
    except Exception:
        target.unlink(missing_ok=True)
        raise
    return target, b"".join(chunks)


def remove_upload(path: Path | None) -> None:
    """Hochgeladene Datei bei einem Fehler wieder löschen (nur normale Datei, nie über einen Link)."""
    if path is None:
        return
    try:
        if path.is_file() and not path.is_symlink():
            path.unlink()
    except OSError:
        pass
