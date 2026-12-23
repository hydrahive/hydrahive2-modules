"""Sicherer Upload einer einzelnen Datei: Größe schon beim Lesen begrenzt, Name nur zur Anzeige."""
from __future__ import annotations

import re
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from python_multipart.exceptions import FormParserError
from starlette.datastructures import UploadFile
from starlette.exceptions import HTTPException
from starlette.formparsers import MultiPartException
from starlette.requests import Request

_FORM_OVERHEAD = 64 * 1024          # Trennzeilen und Köpfe des Formulars


class UploadRejected(ValueError):
    """Die Datei wird nicht angenommen. Der Text ist für den Nutzer."""
    status = 400


class TooLarge(UploadRejected):
    status = 413

    def __init__(self, max_bytes: int) -> None:
        super().__init__(f"Datei zu groß (höchstens {max_bytes // (1024 * 1024)} MB)")


@asynccontextmanager
async def read_upload(request: Request, max_bytes: int) -> AsyncIterator[UploadFile]:
    """Formularfeld ``file`` lesen und beim Überschreiten der Grenze sofort abbrechen. ``UploadFile`` als
    Routen-Parameter läge erst vollständig auf der Platte, egal wie groß."""
    limit = max_bytes + _FORM_OVERHEAD
    announced = request.headers.get("content-length", "")
    if announced.isdecimal() and int(announced) > limit:
        raise TooLarge(max_bytes)
    received = 0

    async def limited():
        nonlocal received
        message = await request.receive()
        received += len(message.get("body", b""))
        if received > limit:
            raise TooLarge(max_bytes)
        return message

    try:
        form = await Request(request.scope, limited).form(max_files=1, max_fields=5)
    except (MultiPartException, HTTPException, FormParserError) as e:      # Starlette < 1.8 reicht den Letzten durch
        raise UploadRejected("Die Übertragung ist unvollständig oder ungültig") from e
    try:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            raise UploadRejected("Es wurde keine Datei übertragen")
        if (file.size or 0) > max_bytes:
            raise TooLarge(max_bytes)
        yield file
    finally:
        await form.close()


def display_name(filename: str) -> str:
    """Letzter Teil des Dateinamens ohne Steuerzeichen. Nie als Pfad benutzen."""
    return "".join(c for c in re.split(r"[\\/]", filename)[-1] if c.isprintable())[:200]
