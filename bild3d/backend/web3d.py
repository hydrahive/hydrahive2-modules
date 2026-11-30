"""three.js für Agenten: `vendor_into` kopiert die feste, mitgelieferte Kopie (`vendor/three/`, 0.184.0) in den Workspace.

Quelle ist ausschließlich die Kopie im Modul (nicht `node_modules` des Kerns); `vendor/three/MANIFEST.json` nennt jede
Datei mit sha256. Ablauf von `vendor_into(workspace, target_rel)`:

1. `target_rel` prüfen: nicht leer, kein NUL, keine `..`-Teile, unter dem Workspace (relativ oder absolut angegeben).
2. Das Manifest lesen und jede Quelldatei gegen ihre Prüfsumme halten (eine veränderte Kopie wird nie ausgeliefert).
3. Den Zielbaum `<workspace>/<target_rel>/vendor/three/` Schritt für Schritt mit `openat` (`O_NOFOLLOW`) anlegen: ein Symlink
   an irgendeiner Stelle – auch ein schon vorhandener Ordner oder eine vorhandene Zieldatei – wird abgelehnt; es gibt keinen
   Moment, in dem ein untergeschobener Link gefolgt würde.
4. Jede Datei schreiben, wieder lesen und die Prüfsumme der Kopie mit dem Manifest vergleichen.
5. Eine importmap-Vorlage ablegen (`importmap.json` und `importmap.html`); die Pfade darin gelten für eine Seite, die direkt
   in `<target_rel>/` liegt.

Fehler sind `Bild3dError`: `bild3d_bad_path` bei verbotenem Pfad, `bild3d_post_failed` bei kaputter Kopie oder Schreibfehler.
"""
from __future__ import annotations

import hashlib
import json
import os
import stat
from pathlib import Path, PurePosixPath

from .errors import Bild3dError
from .paths import MAX_PATH_LEN

VENDOR_DIR = Path(__file__).resolve().parents[1] / "vendor" / "three"
MANIFEST_NAME = "MANIFEST.json"
IMPORTMAP_JSON = "importmap.json"
IMPORTMAP_HTML = "importmap.html"
_MAX_FILE = 8 * 1024 * 1024        # größte Datei der Kopie ist rund 1,4 MB; mehr ist ein Fehler im Manifest

# Wird in der importmap-Vorlage verwendet; relativ zur Seite, die in <target_rel>/ liegt.
_BASE = "./vendor/three/"


def _bad(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_bad_path", detail)


def _post(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


def load_manifest(vendor_dir: Path = VENDOR_DIR) -> dict:
    try:
        manifest = json.loads((vendor_dir / MANIFEST_NAME).read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise _post(f"Manifest unlesbar: {exc.__class__.__name__}") from None
    files = manifest.get("files")
    if not isinstance(files, dict) or not files or manifest.get("version") != "0.184.0":
        raise _post("Manifest ungültig")
    for rel, digest in files.items():
        parts = PurePosixPath(rel).parts
        if (not isinstance(digest, str) or len(digest) != 64 or PurePosixPath(rel).is_absolute()
                or not parts or ".." in parts or "." in parts or "\\" in rel):
            raise _post("Manifest ungültig (Eintrag)")
    return manifest


def importmap(base: str = _BASE) -> dict:
    return {"imports": {
        "three": f"{base}build/three.module.js",
        "three/addons/": f"{base}examples/jsm/",
    }}


def importmap_html(base: str = _BASE) -> str:
    body = json.dumps(importmap(base), indent=2)
    return (
        "<!-- importmap für three.js 0.184.0. In das <head> der Seite einfügen, die in dem Ordner liegt, der `vendor/` enthält. -->\n"
        f'<script type="importmap">\n{body}\n</script>\n'
        "<!-- Dann: import * as THREE from 'three'; import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';\n"
        "     Draco-Decoder:  new DRACOLoader().setDecoderPath('./vendor/three/examples/jsm/libs/draco/gltf/')\n"
        "     KTX2-Decoder:   new KTX2Loader().setTranscoderPath('./vendor/three/examples/jsm/libs/basis/')\n"
        "     Meshopt:        import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js' -->\n"
    )


def _split_target(workspace: Path, target_rel: str) -> tuple[Path, tuple[str, ...]]:
    """(echter Workspace-Pfad, Ordnerteile relativ dazu) oder `bild3d_bad_path`."""
    if not isinstance(target_rel, str) or not target_rel.strip():
        raise _bad("leerer Pfad")
    raw = target_rel.strip()
    if "\x00" in raw or "\\" in raw or len(raw) > MAX_PATH_LEN:
        raise _bad("ungültiger Pfad")
    if ".." in PurePosixPath(raw).parts:
        raise _bad("`..` ist nicht erlaubt")
    real = workspace.resolve()                     # der Workspace selbst darf über Links erreichbar sein
    given = Path(os.path.abspath(workspace))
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
            raise _bad("außerhalb des Workspace")
    else:
        rel = Path(os.path.normpath(raw))
    parts = tuple(p for p in rel.parts if p != ".")
    if not parts or parts[0] == "..":
        raise _bad("zeigt nicht auf einen Ordner im Workspace")
    return real, parts


def _open_dir(parent_fd: int, name: str, *, create: bool) -> int:
    """Unterordner `name` von `parent_fd` öffnen (ohne Link zu folgen); fehlt er, wird er angelegt."""
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
    try:
        return os.open(name, flags, dir_fd=parent_fd)
    except FileNotFoundError:
        if not create:
            raise
    except OSError:
        raise _bad("Symlink oder kein Ordner im Zielpfad") from None
    try:
        os.mkdir(name, 0o755, dir_fd=parent_fd)
        return os.open(name, flags, dir_fd=parent_fd)
    except OSError:
        raise _bad("Zielordner kann nicht angelegt werden (Symlink oder Datei im Weg?)") from None


def _write_file(dir_fd: int, name: str, data: bytes) -> None:
    """Datei `name` in `dir_fd` schreiben; ein vorhandener Link oder Nicht-Datei wird abgelehnt."""
    try:
        info = os.lstat(name, dir_fd=dir_fd)
    except FileNotFoundError:
        info = None
    if info is not None and not stat.S_ISREG(info.st_mode):
        raise _bad(f"`{name}` ist ein Symlink oder keine normale Datei")
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(name, flags, 0o644, dir_fd=dir_fd)
    except OSError:
        raise _bad(f"`{name}` kann nicht geschrieben werden") from None
    with os.fdopen(fd, "wb") as fh:
        fh.write(data)


def _read_back(dir_fd: int, name: str) -> bytes:
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | getattr(os, "O_CLOEXEC", 0), dir_fd=dir_fd)
    with os.fdopen(fd, "rb") as fh:
        return fh.read(_MAX_FILE + 1)


def _read_source(vendor_dir: Path, rel: str, expected: str) -> bytes:
    path = vendor_dir.joinpath(*PurePosixPath(rel).parts)
    try:
        info = os.lstat(path)
        if not stat.S_ISREG(info.st_mode) or info.st_size > _MAX_FILE:
            raise _post(f"Quelldatei `{rel}` ist keine normale Datei oder zu groß")
        data = path.read_bytes()
    except OSError:
        raise _post(f"Quelldatei `{rel}` fehlt") from None
    if hashlib.sha256(data).hexdigest() != expected:
        raise _post(f"Prüfsumme von `{rel}` stimmt nicht mit dem Manifest überein")
    return data


def vendor_into(workspace: Path, target_rel: str, *, vendor_dir: Path = VENDOR_DIR) -> dict:
    """Kopiert `vendor/three/` nach `<workspace>/<target_rel>/vendor/three/` und legt die importmap-Vorlage dazu."""
    manifest = load_manifest(vendor_dir)
    real, parts = _split_target(Path(workspace), target_rel)
    # Erst die Quelle komplett prüfen, dann erst im Workspace etwas anlegen.
    sources = {rel: _read_source(vendor_dir, rel, digest) for rel, digest in sorted(manifest["files"].items())}

    opened: list[int] = []
    try:
        root_fd = os.open(real, os.O_RDONLY | os.O_DIRECTORY)
        opened.append(root_fd)
        cur = root_fd
        for part in (*parts, "vendor", "three"):
            cur = _open_dir(cur, part, create=True)
            opened.append(cur)
        three_fd = cur

        listing: list[dict] = []
        total = 0
        for rel, data in sources.items():
            rel_parts = PurePosixPath(rel).parts
            fd = three_fd
            for sub in rel_parts[:-1]:
                fd = _open_dir(fd, sub, create=True)
                opened.append(fd)
            _write_file(fd, rel_parts[-1], data)
            digest = manifest["files"][rel]
            if hashlib.sha256(_read_back(fd, rel_parts[-1])).hexdigest() != digest:
                raise _post(f"Kopie von `{rel}` stimmt nicht mit der Prüfsumme überein")
            listing.append({"path": rel, "size": len(data), "sha256": digest})
            total += len(data)

        _write_file(three_fd, IMPORTMAP_JSON, (json.dumps(importmap(), indent=2) + "\n").encode())
        _write_file(three_fd, IMPORTMAP_HTML, importmap_html().encode())
    except OSError as exc:
        raise _post(f"Schreibfehler: {exc.__class__.__name__}") from None
    finally:
        for fd in reversed(opened):
            try:
                os.close(fd)
            except OSError:
                pass

    base = "/".join(parts)
    return {
        "version": manifest["version"],
        "target": base,
        "dir": f"{base}/vendor/three",
        "files": listing,
        "count": len(listing),
        "total_bytes": total,
        "importmap_json": f"{base}/vendor/three/{IMPORTMAP_JSON}",
        "importmap_html": f"{base}/vendor/three/{IMPORTMAP_HTML}",
        "importmap": importmap(),
    }
