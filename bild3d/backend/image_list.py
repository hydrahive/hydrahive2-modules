"""Bilddateien im Workspace auflisten (`GET .../images`, Auswahl-Hilfe fürs Hochladen per Pfad).

Eigene Suche statt `os.walk(followlinks=True)` oder `Path.rglob`: versteckte Ordner werden nie betreten, Symlinks
(Datei ODER Ordner) nie gefolgt (`os.walk(followlinks=False)` plus `lstat` je Fund), die Tiefe ist begrenzt. Das ist
nur eine Lese-Hilfe für die Oberfläche (Bildauswahl) – keine sicherheitskritische Pfadprüfung wie `paths.resolve_inside`.
"""
from __future__ import annotations

import os
import stat
from pathlib import Path

ALLOWED_EXT = {".png", ".jpg", ".jpeg", ".webp"}
MAX_DEPTH = 4
MAX_RESULTS = 200


def list_images(workspace: Path) -> list[dict]:
    """Bilddateien (png/jpg/jpeg/webp) im Workspace, neueste zuerst; höchstens `MAX_RESULTS` Treffer."""
    root = workspace.resolve()
    root_depth = len(root.parts)
    found: list[tuple[float, str]] = []
    for dirpath, dirnames, filenames in os.walk(root, followlinks=False):
        current = Path(dirpath)
        depth = len(current.parts) - root_depth
        dirnames[:] = [d for d in dirnames if not d.startswith(".")]
        if depth >= MAX_DEPTH:
            dirnames[:] = []                                    # nicht tiefer als erlaubt absteigen
        for name in filenames:
            if name.startswith("."):
                continue
            if Path(name).suffix.lower() not in ALLOWED_EXT:
                continue
            full = current / name
            try:
                info = os.lstat(full)
            except OSError:
                continue
            if stat.S_ISLNK(info.st_mode) or not stat.S_ISREG(info.st_mode):
                continue
            found.append((info.st_mtime, full.relative_to(root).as_posix()))
    found.sort(key=lambda item: item[0], reverse=True)
    return [{"path": rel, "modified_at": mtime} for mtime, rel in found[:MAX_RESULTS]]
