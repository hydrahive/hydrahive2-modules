"""Ergebnis ablegen: `<workspace>/models/<name>.glb` plus `<name>.json`.

`finalize` bekommt das GLB, das `mesh.process` (Vereinfachen, Ausrichten, Verkleinern) schon nachbearbeitet hat, und dessen
Messwerte (`stats`). Es prüft den Kopf noch einmal und legt GLB und JSON ab. Ohne `stats` (nur für Aufrufer, die nichts
nachbearbeitet haben) steht `postprocessed: false` in der JSON.

Geschrieben wird mit `O_EXCL` (nie über eine vorhandene Datei, nie durch einen Link) in den Ordner `models`, der selbst kein
Symlink sein darf (`paths.models_dir`).
"""
from __future__ import annotations

import json
import os
import re
import struct
import time
from pathlib import Path

from . import clock
from .errors import Bild3dError
from .paths import models_dir

MAX_GLB_BYTES = 200 * 1024 * 1024
_GLB_MAGIC, _JSON_CHUNK = 0x46546C67, 0x4E4F534A
_NAME = re.compile(r"[^a-z0-9_-]+")


_STAT_KEYS = ("triangles_in", "triangles_out", "bytes_in", "bytes_out", "box", "height_m", "scale", "translation", "textured", "texture_px")


def _stats_for_json(stats: dict) -> dict:
    """Nur die Messwerte aus der Nachbearbeitung, die in die JSON gehören (keine Argumentlisten, keine Pfade)."""
    out = {k: stats[k] for k in _STAT_KEYS if k in stats}
    out["postprocess_s"] = stats.get("duration_s")
    return out


def safe_name(image_rel: str) -> str:
    """Dateiname für das Ergebnis aus dem Namen des Eingabebilds: nur a-z, 0-9, `_`, `-`, höchstens 40 Zeichen."""
    stem = Path(image_rel).stem.lower()
    name = _NAME.sub("-", stem).strip("-_")[:40].strip("-_")
    return name or "modell"


def check_glb(data: bytes) -> None:
    """Kopf prüfen: Magic, Version 2, Länge stimmt, erster Block ist JSON. Sonst `bild3d_post_failed`."""
    def bad(why: str) -> Bild3dError:
        return Bild3dError("bild3d_post_failed", why)
    if len(data) > MAX_GLB_BYTES:
        raise bad("Ergebnis ist zu groß")
    if len(data) < 20:
        raise bad("Ergebnis ist kein GLB")
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != _GLB_MAGIC or version != 2:
        raise bad("Ergebnis ist kein GLB (Version 2)")
    if length != len(data):
        raise bad("GLB-Länge stimmt nicht")
    chunk_len, chunk_type = struct.unpack_from("<II", data, 12)
    if chunk_type != _JSON_CHUNK or 20 + chunk_len > len(data):
        raise bad("GLB hat keinen gültigen JSON-Teil")


def _create_exclusive(directory: Path, filename: str) -> int:
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    return os.open(directory / filename, flags, 0o644)


def finalize(job: dict, glb: bytes, stats: dict | None = None) -> tuple[str, str]:
    """GLB prüfen und ablegen. Gibt (glb, json) als Pfade relativ zum Workspace zurück."""
    check_glb(glb)
    workspace = Path(job["workspace"])
    folder = models_dir(workspace)
    base = job["name"]
    for n in range(1, 100):
        name = base if n == 1 else f"{base}-{n}"
        try:
            fd = _create_exclusive(folder, f"{name}.glb")
        except FileExistsError:
            continue
        except OSError:
            raise Bild3dError("bild3d_post_failed", "Ordner `models` nicht beschreibbar") from None
        break
    else:
        raise Bild3dError("bild3d_post_failed", "zu viele Modelle mit demselben Namen")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(glb)
        info = {
            "job_id": job["id"], "source": job["image"], "backend": job["backend"], "quality": job["quality"],
            "max_triangles": job["max_triangles"], "height_m": job["height_m"], "bytes": len(glb),
            "duration_s": round(max(0.0, clock.now() - (job.get("started_at") or job["created_at"])), 1),
            "finished_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(clock.now())),
            "postprocessed": stats is not None,
        }
        if stats is not None:
            info.update(_stats_for_json(stats))
            info["bytes"] = len(glb)
        fd2 = _create_exclusive(folder, f"{name}.json")
        with os.fdopen(fd2, "w", encoding="utf-8") as handle:
            json.dump(info, handle, ensure_ascii=False, indent=2)
    except Exception:
        remove_results(workspace, f"models/{name}.glb", f"models/{name}.json")
        raise
    return f"models/{name}.glb", f"models/{name}.json"


def remove_results(workspace: Path, *relative: str | None) -> None:
    """Eigene Ergebnisdateien wieder entfernen (nur normale Dateien direkt in `models`, nie über Links hinweg)."""
    folder = workspace.resolve() / "models"
    for rel in relative:
        if not rel or Path(rel).parent.as_posix() != "models":
            continue
        target = folder / Path(rel).name
        try:
            if target.is_file() and not target.is_symlink():
                target.unlink()
        except OSError:
            pass
