"""Eigene Pfadprüfung der 3D-Werkstatt – bewusst NICHT `hydrahive.tools._path.safe_path`.

`safe_path` löst den Pfad auf (`resolve()`) und prüft nur das Ziel; ein Symlink im Workspace, der nach außen zeigt, würde
also nur dann auffallen, wenn das Ziel außerhalb liegt, und ein Link auf eine Datei im Workspace gälte als normale Datei.
Hier gilt strenger (Zieldokument bild3d.md 4.2):

- `..` in irgendeinem Teil des Pfads wird abgelehnt (auch wenn er am Ende im Workspace läge).
- Der Pfad muss unter dem Workspace liegen (absolut oder relativ angegeben).
- Jedes Glied des Pfads unterhalb des Workspace wird mit `lstat` geprüft: ein Symlink – auf eine Datei ODER auf einen
  Ordner, am Ende ODER mittendrin – wird abgelehnt.
- Das Ziel muss eine normale Datei sein.

Beim Lesen öffnet `images.read_regular_file` die Datei zusätzlich mit `O_NOFOLLOW`, damit zwischen Prüfung und Lesen kein
Link untergeschoben werden kann.
"""
from __future__ import annotations

import os
import stat
from pathlib import Path, PurePosixPath

from .errors import Bild3dError

MAX_PATH_LEN = 1024


def _fail(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_bad_path", detail)


def resolve_inside(workspace: Path, requested: str) -> Path:
    """Prüft `requested` und gibt den Pfad (unter dem echten Ort des Workspace) zurück, sonst `Bild3dError(bild3d_bad_path)`."""
    if not isinstance(requested, str) or not requested.strip():
        raise _fail("leerer Pfad")
    raw = requested.strip()
    if "\x00" in raw or len(raw) > MAX_PATH_LEN:
        raise _fail("ungültiger Pfad")
    if ".." in PurePosixPath(raw).parts:
        raise _fail("`..` ist nicht erlaubt")

    given = Path(os.path.abspath(workspace))
    real = workspace.resolve()                       # der Workspace selbst darf über Links erreichbar sein
    if raw.startswith("/"):
        candidate = Path(os.path.normpath(raw))
        rel = None
        for root in (real, given):
            try:
                rel = candidate.relative_to(root)
                break
            except ValueError:
                continue
        if rel is None:
            raise _fail("außerhalb des Workspace")
    else:
        rel = Path(os.path.normpath(raw))
    if not rel.parts or rel.parts[0] == "..":
        raise _fail("zeigt nicht auf eine Datei im Workspace")

    current = real
    mode = 0
    for part in rel.parts:
        current = current / part
        try:
            info = os.lstat(current)
        except FileNotFoundError:
            raise _fail("Datei nicht gefunden") from None
        except OSError:
            raise _fail("nicht lesbar") from None
        if stat.S_ISLNK(info.st_mode):
            raise _fail("Symlinks sind nicht erlaubt")
        mode = info.st_mode
    if not stat.S_ISREG(mode):
        raise _fail("keine normale Datei")
    return current


def relative_to_workspace(workspace: Path, path: Path) -> str:
    return path.relative_to(workspace.resolve()).as_posix()


def _ensure_subdir(workspace: Path, name: str) -> Path:
    """`<workspace>/<name>` – wird angelegt, darf aber kein Symlink und keine Datei sein."""
    target = workspace.resolve() / name
    try:
        info = os.lstat(target)
    except FileNotFoundError:
        target.mkdir(mode=0o755)
        return target
    if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
        raise _fail(f"`{name}` ist kein normaler Ordner")
    return target


def models_dir(workspace: Path) -> Path:
    """`<workspace>/models` – wird angelegt, darf aber kein Symlink und keine Datei sein."""
    return _ensure_subdir(workspace, "models")


def print_dir(workspace: Path) -> Path:
    """`<workspace>/print` – Ausgabeordner für `printprep.prepare` (STL/3MF/Bericht), gleiche Absicherung wie `models_dir`."""
    return _ensure_subdir(workspace, "print")


def uploads_dir(workspace: Path) -> Path:
    """`<workspace>/bild3d/uploads` – wird (inkl. `bild3d`) angelegt; jede Ebene darf kein Symlink und keine Datei sein."""
    return _bild3d_subdir(workspace, "uploads")


def printer_snaps_dir(workspace: Path) -> Path:
    """`<workspace>/bild3d/printer` – Kamera-Standbilder des Werkzeugs `printer_camera`, Absicherung wie `uploads_dir`."""
    return _bild3d_subdir(workspace, "printer")


def _bild3d_subdir(workspace: Path, name: str) -> Path:
    base = workspace.resolve() / "bild3d"
    target = base / name
    for level in (base, target):
        try:
            info = os.lstat(level)
        except FileNotFoundError:
            level.mkdir(mode=0o755)
            continue
        if stat.S_ISLNK(info.st_mode) or not stat.S_ISDIR(info.st_mode):
            raise _fail(f"`bild3d/{name}` ist kein normaler Ordner")
    return target
