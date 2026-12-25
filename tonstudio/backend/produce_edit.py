"""Eine fertige Fassung nachbearbeiten (SPEC-STUDIO.md §6.7 Punkt 7): Welche Aufnahme darf dafür noch einmal hinaus?

Nur Clips aus einem Produzieren-Auftrag desselben Songs, und nur ohne Gesang: Solche mit Gesang lehnt der Anbieter ab, kosten
kann es trotzdem. Was in den Auftrag gehört, steht in der Begleitdatei der Ausgangsfassung und kommt nicht vom Browser.
"""
from __future__ import annotations

import math
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

from . import storage
from ._ffprobe import probe_audio
from .library import _read_sidecar
from .produce import MAX_S, MIN_S

EditKind = Literal["remove", "add", "swap", "isolate", "section", "extend"]


class EditIn(BaseModel):
    source_rel: str = Field(min_length=1, max_length=500)
    kind: EditKind


class EditRejected(ValueError):
    """``code``: clip_not_found, edit_vocals, edit_vocals_unknown oder edit_length"""
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _own_take(project_id: str, song_id: str, source_rel: str) -> tuple[Path, dict] | None:
    # Aufnahmen vom Mikrofon zuerst, egal was in ihrer Begleitdatei steht oder wohin ``clips/`` zeigt.
    if storage.leads_to_recording(project_id, source_rel):
        return None
    path = storage.safe_under(storage.workspace_root(project_id), source_rel)
    if path is None or path.parent != storage.clips_dir(project_id).resolve() or path.suffix != ".mp3" or not path.is_file():
        return None
    meta = _read_sidecar(path)
    template = meta.get("template_rel") if isinstance(meta, dict) else None
    if not isinstance(template, str) or meta.get("origin") != "generated" or meta.get("song_id") != song_id:
        return None
    return None if storage.leads_to_recording(project_id, template) else (path, meta)


def _number(value: object) -> float | None:
    if not isinstance(value, (int, float)) or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except OverflowError:
        return None
    return number if math.isfinite(number) else None          # ``NaN`` und ``Infinity`` wären kein gültiges JSON


async def prepare(project_id: str, order: dict) -> tuple[Path, dict]:
    """Datei, die hinausgeht, und der Auftrag mit den Angaben der Ausgangsfassung. Sonst ``EditRejected``."""
    found = _own_take(project_id, order["song_id"], order["edit"]["source_rel"])
    if found is None:
        raise EditRejected("clip_not_found")
    path, meta = found
    # Vor dem Messen: Danach könnte unter dem Namen eine Verknüpfung liegen, die woandershin zeigt.
    source_rel = f"{storage.rel_to_workspace(project_id, path.parent)}/{path.name}"
    if meta.get("vocals") is not False:
        raise EditRejected("edit_vocals" if meta.get("vocals") is True else "edit_vocals_unknown")
    info = await probe_audio(path)
    if info is None or not MIN_S <= info["duration"] <= MAX_S + 0.1:
        raise EditRejected("edit_length")
    edit = {**order["edit"], "source_rel": source_rel, "source_name": str(meta.get("name") or "")[:120]}
    return path, {**order, "edit": edit, "template_rel": meta["template_rel"], "from_s": _number(meta.get("from_s")) or 0.0,
                  "template_gain_db": _number(meta.get("template_gain_db")), "lyrics_version": None}
