"""Liedtext eines Songs (SPEC.md §5.2), solange er im Studio liegt.

    <song>/lyrics.md        der aktuelle Text, Markdown mit Marken wie [Verse 1]
    <song>/lyrics/<n>.md    jede Version, auch die aktuelle. Sie ändern sich nie: Clips merken sich ihre Nummer.

Aktuell ist die höchste Nummer. Hat jemand ``lyrics.md`` außerhalb des Studios geändert, wird daraus beim nächsten Zugriff
eine neue Version. Dasselbe rettet einen Text, wenn der Server zwischen den beiden Dateien abstürzt.
Alles läuft über geöffnete Ordner (nofollow.py). Verknüpfungen und kaputte Dateien bleiben liegen: ``LyricsUnreadable``.
"""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Annotated

from pydantic import AfterValidator, BaseModel, ConfigDict, Field

from . import storage
from .export_orders import MAX_LYRICS
from .nofollow import Folder, Untrusted
from .songs import LOCK

NAME = "lyrics.md"
FOLDER = "lyrics"
# JSON braucht höchstens 12 Bytes je Zeichen (Emoji als zwei \\uXXXX), dazu die Hülle.
MAX_BODY_BYTES = 12 * MAX_LYRICS + 1024
MAX_VERSION = 999_999_999
_VERSION_FILE = re.compile(r"([1-9][0-9]{0,8})\.md")


class LyricsUnreadable(RuntimeError):
    pass


class LyricsConflict(RuntimeError):
    def __init__(self, current: int):
        super().__init__(f"Der Liedtext wurde inzwischen geändert (Version {current})")
        self.current = current


def clean(text: str) -> str:
    """Einheitliche Zeilenenden, keine Steuerzeichen. Sonst bleibt der Text, wie er ist, auch Leerzeilen am Rand."""
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = "".join(c for c in text if c in "\n\t" or unicodedata.category(c) != "Cc")
    if len(text) > MAX_LYRICS:
        raise ValueError(f"Er ist zu lang (höchstens {MAX_LYRICS} Zeichen)")
    return text


class LyricsIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    expected_version: int = Field(ge=0)
    text: Annotated[str, AfterValidator(clean)]


@contextmanager
def _song(project_id: str, song_id: str) -> Iterator[Folder | None]:
    """Ordner des Songs, ``None`` wenn es ihn nicht gibt oder er im Papierkorb liegt. Die Sperre teilt er sich mit
    dem Papierkorb, sonst landete ein Text in einem Ordner, der gerade verschoben wird."""
    with LOCK:
        folder = None
        if storage.is_valid_id(song_id):
            try:
                with Folder.at(storage.workspace_root(project_id).resolve()) as root:
                    folder = root.sub("tonstudio", "songs", song_id)
            except FileNotFoundError:          # auch ``Untrusted``: So hält es das Lesen eines Songs ebenfalls.
                pass
        if folder is None:
            yield None
            return
        with folder:
            try:
                yield folder if folder.size("song.json") is not None else None
            except Untrusted as e:
                raise LyricsUnreadable from e


def _read(folder: Folder, name: str) -> str | None:
    try:
        with folder.file(name, linked=True) as f:
            raw = f.read(4 * MAX_LYRICS + 1)          # UTF-8 braucht höchstens 4 Bytes je Zeichen
    except Untrusted:
        raise
    except FileNotFoundError:
        return None
    try:
        return clean(raw.decode())
    except ValueError as e:          # auch UnicodeDecodeError
        raise LyricsUnreadable from e


def _versions(song: Folder) -> Folder | None:
    try:
        return song.sub(FOLDER)
    except Untrusted:
        raise
    except FileNotFoundError:
        return None


def _numbers(folder: Folder | None) -> list[int]:
    return sorted(int(m[1]) for n in folder.names() if (m := _VERSION_FILE.fullmatch(n))) if folder else []


def _add(song: Folder, number: int, text: str) -> None:
    with song.make(FOLDER) as folder:
        folder.replace(f"{number}.md", text.encode())


def _current(song: Folder) -> dict:
    text, folder = _read(song, NAME), _versions(song)
    number = max(_numbers(folder), default=0)
    if folder is None and text is None:
        return {"version": 0, "text": ""}
    with folder or song.make(FOLDER) as versions:
        known = _read(versions, f"{number}.md") if number else ""
    if known is None:
        raise LyricsUnreadable
    if text is None or text == known:
        return {"version": number, "text": known}
    _add(song, number + 1, text)
    return {"version": number + 1, "text": text}


def get(project_id: str, song_id: str) -> dict | None:
    """``{version, text}``, ohne gespeicherten Text ist ``version`` 0. ``None``: Den Song gibt es nicht."""
    with _song(project_id, song_id) as song:
        return _current(song) if song else None


def peek(project_id: str, song_id: str) -> str | None:
    """Der geltende Text, ohne etwas anzulegen: ``get`` hält einen von außen geänderten Text gleich als Version fest.
    ``None``: Den Song gibt es nicht."""
    with _song(project_id, song_id) as song:
        if song is None:
            return None
        text, folder = _read(song, NAME), _versions(song)
        if folder is None:
            return text or ""
        with folder:
            number = max(_numbers(folder), default=0)
            known = _read(folder, f"{number}.md") if number and text is None else text
        if known is None and number:
            raise LyricsUnreadable
        return known or ""


def save(project_id: str, song_id: str, body: object) -> dict | None:
    """Speichert als neue Version. ``ValidationError``, ``LyricsConflict`` oder ``LyricsUnreadable``: Dann bleibt alles, wie es war.
    Steht genau dieser Text schon da, ist es kein Konflikt: Vielleicht ging nur die letzte Antwort verloren."""
    order = LyricsIn.model_validate(body)
    with _song(project_id, song_id) as song:
        if song is None:
            return None
        current = _current(song)
        if order.text == current["text"]:
            return current
        if order.expected_version != current["version"]:
            raise LyricsConflict(current["version"])
        song.replace(NAME, order.text.encode())
        _add(song, current["version"] + 1, order.text)
        return {"version": current["version"] + 1, "text": order.text}


def listing(project_id: str, song_id: str) -> list[dict] | None:
    """Alle Versionen, neueste zuerst: ``{version, current, updated_at}``"""
    with _song(project_id, song_id) as song:
        if song is None:
            return None
        current = _current(song)["version"]
        folder = _versions(song)
        if folder is None:
            return []
        with folder:
            found = [(n, folder.changed(f"{n}.md")) for n in reversed(_numbers(folder))]
    return [{"version": n, "current": n == current, "updated_at": datetime.fromtimestamp(at, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
            for n, at in found if at is not None]


def version(project_id: str, song_id: str, number: int) -> dict | None:
    """Eine Version. ``None``, wenn es sie oder den Song nicht gibt."""
    if not 1 <= number <= MAX_VERSION:
        return None
    with _song(project_id, song_id) as song:
        folder = _versions(song) if song else None
        if folder is None:
            return None
        with folder:
            text = _read(folder, f"{number}.md")
        return None if text is None else {"version": number, "text": text}
