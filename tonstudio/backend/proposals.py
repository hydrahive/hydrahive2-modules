"""Vorschläge von Agenten zu einem Song (Paket R2). Jeder ist eine Datei im Song-Ordner, ``proposals/<id>.json``.

Der Song selbst ändert sich hier nie: Übernommen wird im Browser über das normale Bearbeiten, der Server merkt sich danach nur
den Zustand. Mit dem Song-Ordner wandern die Vorschläge auch in den Papierkorb und zurück.
"""
from __future__ import annotations

import json
import os
from collections import OrderedDict
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import BinaryIO

from . import song_folder, storage
from .nofollow import Folder, Untrusted
from .proposal_model import State, checked

FOLDER = "proposals"
MAX_OPEN = 20
MAX_CLOSED = 50          # Übernommene und verworfene zusammen, danach verschwinden die ältesten.
MAX_BYTES = 2 * 1024 * 1024          # Zwei höchstlange Liedtexte brauchen 800.000 (4 Bytes je Zeichen).
MAX_KNOWN = 2_000

# Geprüfte Kurzfassungen, ``None``: nicht lesbar. Sonst prüfte jede Liste alle Noten neu und hielte solange die Sperre aller
# Songs. Der Schlüssel ändert sich mit jeder Änderung an der Datei. Zugriff nur unter dieser Sperre (``song_folder.opened``).
# Als Text, weil sie für alle Projekte gelten: Wer eine Antwort verändert, verändert so nur seine eigene.
_known: OrderedDict[tuple, str | None] = OrderedDict()


class ProposalsUnreadable(RuntimeError):
    """Kaputte Datei oder eine Verknüpfung an ihrer Stelle"""


class ProposalMissing(RuntimeError):
    pass


class ProposalsFull(RuntimeError):
    def __init__(self) -> None:
        super().__init__(f"Zu diesem Song gibt es schon {MAX_OPEN} offene Vorschläge")


class ProposalState(RuntimeError):
    """Der Vorschlag steht inzwischen anders, als der Aufrufer annimmt."""
    def __init__(self, current: str) -> None:
        super().__init__(f"Der Vorschlag ist inzwischen {current}")
        self.current = current


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


@contextmanager
def _song(project_id: str, song_id: str) -> Iterator[Folder | None]:
    try:
        with song_folder.opened(project_id, song_id) as song:
            yield song
    except Untrusted as e:
        raise ProposalsUnreadable from e


def _folder(song: Folder) -> Folder | None:
    try:
        return song.sub(FOLDER)
    except Untrusted:
        raise
    except FileNotFoundError:
        return None


def _read(folder: Folder, proposal_id: str) -> dict:
    if not storage.is_valid_id(proposal_id):
        raise ProposalMissing
    try:
        with folder.file(f"{proposal_id}.json", linked=True) as f:
            return _parse(f, proposal_id)
    except Untrusted:
        raise
    except FileNotFoundError as e:
        raise ProposalMissing from e


def _parse(file: BinaryIO, proposal_id: str) -> dict:
    raw = file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise ProposalsUnreadable
    try:
        return checked({**json.loads(raw), "id": proposal_id})
    except (ValueError, TypeError, RecursionError) as e:          # auch ValidationError
        raise ProposalsUnreadable from e


def _brief(folder: Folder, proposal_id: str) -> dict | None:
    """Kurzfassung ohne Noten, ``None``: nicht lesbar"""
    try:
        with folder.file(f"{proposal_id}.json", linked=True) as f:
            info = os.fstat(f.fileno())
            key = (proposal_id, info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns)
            if key not in _known:
                # Aus derselben geöffneten Datei: Unter dem Namen kann inzwischen eine andere liegen.
                try:
                    _known[key] = json.dumps(summary(_parse(f, proposal_id)))
                except ProposalsUnreadable:
                    _known[key] = None
    except FileNotFoundError:          # auch ``Untrusted``
        return None
    while len(_known) > MAX_KNOWN:
        _known.popitem(last=False)
    _known.move_to_end(key)
    text = _known[key]
    return None if text is None else json.loads(text)


def _all(folder: Folder | None) -> tuple[list[dict], int]:
    """Kurzfassungen aller lesbaren, neueste zuerst, und wie viele nicht lesbar sind"""
    found, broken = [], 0
    for name in folder.names() if folder else []:
        if not name.endswith(".json") or not storage.is_valid_id(name[:-5]):
            continue
        brief = _brief(folder, name[:-5])
        if brief is None:
            broken += 1
        else:
            found.append(brief)
    found.sort(key=lambda p: (p["origin"]["created_at"], p["id"]), reverse=True)
    return found, broken


def _write(folder: Folder, proposal: dict) -> None:
    folder.replace(f"{proposal['id']}.json", json.dumps(proposal, ensure_ascii=False).encode())


def _prune(folder: Folder) -> None:
    closed = sorted((p for p in _all(folder)[0] if p["state"] != "open"), key=lambda p: (p["updated_at"], p["id"]))
    for p in closed[:max(0, len(closed) - MAX_CLOSED)]:
        folder.remove(f"{p['id']}.json")


def _open_count(folder: Folder) -> int:
    return sum(p["state"] == "open" for p in _all(folder)[0])


def count_lines(text: str) -> int:
    """Zeilen, wie tonstudio_song und das Studio sie zählen. Ein leerer Text hat keine."""
    return text.count("\n") + 1 if text else 0


def summary(proposal: dict) -> dict:
    """Für Listen: ohne die Noten und ohne den Liedtext selbst. Songablauf und Mix bleiben, wie sie sind."""
    if proposal["kind"] == "lyrics":
        return {**{k: v for k, v in proposal.items() if k not in ("text", "before")},
                "lines": count_lines(proposal["text"]), "lines_before": count_lines(proposal["before"])}
    pattern = proposal.get("pattern")
    if pattern is None:
        return dict(proposal)
    return {**{k: v for k, v in proposal.items() if k != "pattern"},
            "notes": len(pattern["notes"]), "pattern_length": pattern["length"]}


def create(project_id: str, song_id: str, body: dict) -> tuple[dict, int] | None:
    """Legt einen offenen Vorschlag ab. Ergibt ihn und die Zahl der offenen, ``None``: Den Song gibt es nicht."""
    now = _now()
    origin = {**(body.get("origin") or {}), "created_at": now}
    proposal = checked({**body, "id": storage.new_id(), "state": "open", "origin": origin, "updated_at": now})
    with _song(project_id, song_id) as song:
        if song is None:
            return None
        with song.make(FOLDER) as folder:
            count = _open_count(folder)
            if count >= MAX_OPEN:
                raise ProposalsFull
            _write(folder, proposal)
            return proposal, count + 1


def listing(project_id: str, song_id: str) -> dict | None:
    """``{proposals, unreadable}``, neueste zuerst. ``None``: Den Song gibt es nicht."""
    with _song(project_id, song_id) as song:
        if song is None:
            return None
        folder = _folder(song)
        if folder is None:
            return {"proposals": [], "unreadable": 0}
        with folder:
            found, broken = _all(folder)
        return {"proposals": found, "unreadable": broken}


def get(project_id: str, song_id: str, proposal_id: str) -> dict | None:
    with _song(project_id, song_id) as song:
        if song is None:
            return None
        folder = _folder(song)
        if folder is None:
            raise ProposalMissing
        with folder:
            return _read(folder, proposal_id)


def change(project_id: str, song_id: str, proposal_id: str, state: State) -> dict | None:
    """Meldet einen neuen Zustand. Ist er schon erreicht, bleibt alles, wie es ist (``changed`` ist dann falsch). Zwischen
    übernommen und verworfen geht es nur über offen: Sonst überholte eine alte Ansicht, was inzwischen entschieden ist."""
    with _song(project_id, song_id) as song:
        if song is None:
            return None
        folder = _folder(song)
        if folder is None:
            raise ProposalMissing
        with folder:
            proposal = _read(folder, proposal_id)
            if proposal["state"] == state:
                return {**summary(proposal), "changed": False}
            if "open" not in (state, proposal["state"]):
                raise ProposalState(proposal["state"])
            if state == "open" and _open_count(folder) >= MAX_OPEN:
                raise ProposalsFull
            proposal = {**proposal, "state": state, "updated_at": _now()}
            _write(folder, proposal)
            if state != "open":
                _prune(folder)
            return {**summary(proposal), "changed": True}
