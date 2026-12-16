"""Vor-Druck-Prüfung gegen den LIVE-Zustand des Druckers (D2) -- gemeinsam für Route und Agenten-Werkzeug.

Ablauf: Datei aus dem Workspace lesen (ohne Symlink, gedeckelt) -> optional `printer_model_id` auf N10 patchen
(gepatchte Kopie NEBEN der Datei, nie überschreiben) -> Status frisch per MQTT `pushall` holen (nicht den Poller-Stand,
der kann 30 s alt sein) -> `precheck.check_bytes`. Zusätzlich gesperrt: der Drucker ist gerade beschäftigt.

Der Druckstart (`routes_print.py`) nutzt dieselbe Prüfung auf DIESELBEN Bytes, die er danach hochlädt.
"""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

from .. import clock
from ..errors import Bild3dError
from ..images import read_regular_file
from . import client, net_guard, precheck, store, tunnel6000

BUSY_STATES = frozenset({"RUNNING", "PAUSE", "PREPARE", "SLICING"})
PATCH_TAG = "_n10"


def check_name(path: Path) -> str:
    name = path.name
    if not net_guard.REMOTE_NAME.fullmatch(name):
        raise Bild3dError("bild3d_printer_bad_input",
                          "nur .3mf/.gcode.3mf, Name aus Buchstaben, Ziffern, . _ - und Leerzeichen")
    return name


def read_slice(path: Path) -> bytes:
    """O_NOFOLLOW + fstat + gedeckeltes Lesen (Review #504 M2)."""
    try:
        return read_regular_file(path, tunnel6000.MAX_UPLOAD_BYTES)
    except Bild3dError as err:
        raise Bild3dError("bild3d_printer_file_too_large" if err.code == "bild3d_bad_image" else err.code) from None


def _patched_name(name: str, n: int) -> str:
    low = name.lower()
    ext = ".gcode.3mf" if low.endswith(".gcode.3mf") else ".3mf"
    stem = name[: -len(ext)]
    return f"{stem}{PATCH_TAG}{ext}" if n == 1 else f"{stem}{PATCH_TAG}-{n}{ext}"


def write_patched(path: Path, data: bytes) -> Path:
    """Legt die Kopie exklusiv (`O_EXCL|O_NOFOLLOW`) neben `path` an -- nie über eine vorhandene Datei oder einen Link.
    `path` kommt aus `resolve_inside` (Ordnerkette ohne Symlinks, im Workspace)."""
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0)
    for n in range(1, 50):
        target = path.parent / _patched_name(path.name, n)
        if not net_guard.REMOTE_NAME.fullmatch(target.name):
            break
        try:
            fd = os.open(target, flags, 0o644)
        except FileExistsError:
            continue
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
        return target
    raise Bild3dError("bild3d_post_failed", "gepatchte Kopie ließ sich nicht anlegen")


def maybe_patch(path: Path, data: bytes) -> tuple[bytes, Path | None]:
    """Nur wenn `printer_model_id` nicht N10 ist; eine unlesbare Datei bleibt, wie sie ist (die Prüfung meldet es)."""
    try:
        if precheck.read_3mf(data)["model_id"] == precheck.MODEL_ID:
            return data, None
        patched = precheck.patch_model_id(data)
    except precheck.BadSliceFile:
        return data, None
    return patched, write_patched(path, patched)


async def live_status(printer: dict, code: str) -> dict:
    raw, fingerprint = await client.fetch_status(host=printer["host"], serial=printer["serial"], password=code,
                                                   known_fingerprint=printer["cert_fingerprint"])
    fields = {"last_status_json": json.dumps(raw)[:200_000], "last_seen_at": clock.now()}
    if fingerprint and fingerprint != printer["cert_fingerprint"]:
        fields["cert_fingerprint"] = fingerprint
        printer["cert_fingerprint"] = fingerprint
    store.update(printer["id"], **fields)
    return raw


def evaluate(data: bytes, raw: dict) -> dict:
    result = precheck.check_bytes(data, raw)
    inner = raw.get("print") if isinstance(raw.get("print"), dict) else {}
    state = inner.get("gcode_state")
    result["gcode_state"] = state
    if state in BUSY_STATES:
        result["problems"].append(f"Der Drucker ist gerade beschäftigt ({state}) – erst nach dem Ende starten")
        result["ok"] = False
    return result


async def check_live(printer: dict, code: str, data: bytes) -> dict:
    raw = await live_status(printer, code)
    return await asyncio.to_thread(evaluate, data, raw)
