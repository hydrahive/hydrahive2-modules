"""Song-Format v2, Teil Pads: eigenes Sample aus der Bibliothek statt des Klangs einer Tonhöhe (SPEC-STUDIO.md §4, §6.5).

Ob die Quelle im Projekt liegt und eine Audiodatei ist, prüfen die Routen (``routes._check_sources``), wie bei Clips.
"""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator

MAX_PADS = 128                     # je Spur, eines je Tonhöhe
MAX_SECONDS = 86_400               # ein Tag, weit über der Länge jedes Samples


class Pad(BaseModel):
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)
    source_rel: str = Field(min_length=1, max_length=500)
    start_s: float = Field(default=0.0, ge=0, le=MAX_SECONDS)
    end_s: float | None = Field(default=None, le=MAX_SECONDS)          # None = bis zum Schluss der Datei
    tune: float = Field(default=0.0, ge=-24, le=24)     # Halbtöne
    gain_db: float = Field(default=0.0, ge=-60, le=24)
    pan: float = Field(default=0.0, ge=-1.0, le=1.0)
    choke: int = Field(default=0, ge=0, le=8)           # 0 = keine, sonst Gruppe, deren Pads sich abschneiden

    @model_validator(mode="after")
    def _range(self) -> "Pad":
        if self.end_s is not None and self.end_s <= self.start_s:
            raise ValueError("end_s muss nach start_s liegen")
        return self
