"""Klangbänke für den Klangmotor im Browser (SPEC-STUDIO.md §7).

Bisher nur die mitgelieferte Bank (FluidR3Mono GM, MIT, ``assets/``). Eigene Bänke je Projekt folgen mit A8.
"""
from __future__ import annotations

from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Depends, status
from fastapi.responses import FileResponse

from hydrahive.api.middleware.auth import require_auth
from hydrahive.api.middleware.errors import coded

router = APIRouter()
BUILTIN = Path(__file__).resolve().parent / "assets" / "FluidR3Mono_GM.sf3"


@router.get("/soundfonts/{soundfont_id}")
def get_soundfont(soundfont_id: str, auth: Annotated[tuple[str, str], Depends(require_auth)]) -> FileResponse:
    """Der Browser hängt die SHA-256 als ``?v=`` an, deshalb darf er die Antwort dauerhaft behalten."""
    if soundfont_id != "builtin" or not BUILTIN.is_file():
        raise coded(status.HTTP_404_NOT_FOUND, "soundfont_not_found")
    return FileResponse(BUILTIN, media_type="application/octet-stream",
                        headers={"Cache-Control": "private, max-age=31536000, immutable"})
