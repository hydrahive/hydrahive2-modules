"""Bausteine, die mehrere Teile des Song-Formats brauchen."""
from __future__ import annotations

from typing import Annotated, Any, TypeVar

from pydantic import FailFast, Field, WrapValidator

MAX_TICK = 1_000_000_000          # rund 290 Stunden bei 120 BPM; hält Rechnungen im Browser exakt
Tick = Annotated[int, Field(ge=0, le=MAX_TICK)]


def _entry_by_entry(value: Any, handler: Any) -> Any:
    if not isinstance(value, dict):
        return handler(value)
    out: dict = {}
    for k, v in value.items():
        out.update(handler({k: v}))
    return out


# Jede Liste und jedes Wörterbuch im Song hört beim ersten kaputten Eintrag auf. Sonst sammelt pydantic alle Fehler:
# 200.000 kaputte Ereignisse (1,4 MB) kosteten 2,3 GB Speicher. ``FailFast`` gilt für Wörterbücher erst ab
# pydantic 2.14, ältere brechen damit schon beim Laden ab. Deshalb prüft ``FastDict`` Eintrag für Eintrag.
T = TypeVar("T")
K = TypeVar("K")
FastList = Annotated[list[T], FailFast()]
FastDict = Annotated[dict[K, T], WrapValidator(_entry_by_entry)]
