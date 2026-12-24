"""Song-Format v2, Teil Loops: Audio-Loop auf einem Launchpad-Platz einer Audiospur (SPEC-STUDIO.md §4).

Ob die Quelle im Projekt liegt und eine Audiodatei ist, prüfen die Routen (``routes._check_sources``), wie bei Pads.
"""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .song_model_pad import MAX_SECONDS

MAX_SLOTS = 8                      # A bis H
MAX_LOOP_BARS = 256


class AudioLoop(BaseModel):
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)
    source_rel: str = Field(min_length=1, max_length=500)
    start_s: float = Field(default=0.0, ge=0, le=MAX_SECONDS)
    end_s: float | None = Field(default=None, le=MAX_SECONDS)          # None = bis zum Schluss der Datei
    bars: int = Field(ge=1, le=MAX_LOOP_BARS)                          # ganze Takte, die ein Durchlauf füllt
    gain_db: float = Field(default=0.0, ge=-60, le=24)

    @model_validator(mode="after")
    def _range(self) -> "AudioLoop":
        if self.end_s is not None and self.end_s <= self.start_s:
            raise ValueError("end_s muss nach start_s liegen")
        return self
