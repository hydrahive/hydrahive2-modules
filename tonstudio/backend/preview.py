"""Hörprobe: ein Song oder ein Teil davon als MP3 unter ``tonstudio/previews/<id>.mp3``, auf Wunsch mit einem Vorschlag darin.
Steckt eine Aufnahme vom Mikrofon darin, unter ``tonstudio/recordings/previews/``: ``storage.is_recording`` erkennt sie am Ordner.

Zwischenstände liegen in Dateien ohne Namen, davon bleibt auch nach einem Absturz nichts. Es bleiben je Ordner
die letzten ``KEEP`` Hörproben."""
from __future__ import annotations

import asyncio
import os
from collections import Counter
from contextlib import ExitStack
from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

from . import recordings, render_run, soundfonts, storage
from ._ffprobe import FORMATS, probe_any, probe_open, run
from .nofollow import Folder, reopen
from .render_run import SAMPLE_RATE, Rendered, RenderFailed, Sound
from .sounding import Clock, clip_end, why_silent

FOLDER = "previews"
KEEP = 50
MAX_WAITING = 8          # alle zusammen …
MAX_PER_USER = 2          # … und je Nutzer, samt der laufenden: So legt keiner die Hörproben der anderen still.
KEEP_FREE_BYTES = 2 * 1000 ** 3
# Wie im Browser, frontend/engine/samples.ts
MAX_SOUND_BYTES, MAX_SOUND_S = 50 * 1024 * 1024, 330
MAX_SOUNDS = 200          # Jeder hält eine Datei offen, der Server hat davon nur begrenzt viele.
TIMEOUT_S = 300.0          # alles zusammen, ohne Warten
MAX_SOUNDS_BYTES = 1024 ** 3          # entpackt zusammen, wie in frontend/render/program.ts
_PEAK = 0.891          # −1 dB: Lauteres wird abgesenkt, sonst übersteuert das MP3.
_FADE_S = 0.03

_one = asyncio.Semaphore(1)
_waiting = 0
_users: Counter[str] = Counter()


class Busy(RuntimeError):
    """Es warten schon zu viele Hörproben. ``own``: Es sind die dieses Nutzers."""
    def __init__(self, own: bool) -> None:
        super().__init__()
        self.own = own


@dataclass(frozen=True)
class Preview:
    path: Path
    sound: Rendered
    recorded: bool          # enthält womöglich eine Aufnahme vom Mikrofon


def _shelf(project_id: str, recorded: bool) -> Folder:
    if recorded:
        with recordings.shelf(project_id, make=True) as own:
            return own.make(FOLDER)
    with Folder.at(storage.workspace_root(project_id).resolve()) as root, root.make("tonstudio") as top:
        return top.make(FOLDER)


def _sources(song: dict, proposal: dict | None, span: tuple[int, int] | None) -> list[str]:
    """Audiodateien, die zu hören sein könnten. Weggelassen wird nur, was sicher schweigt: Fehlt eine nötige, meldet es das
    Render-Programm. Ein Mix kann Spuren einschalten, ein neuer Ablauf Clips verschieben, eine Seitenkette hört auch Stummes."""
    kind, clock = (proposal or {}).get("kind"), Clock(song["tempo_map"])
    keyed = any((x.get("sidechain") or {}).get("source") for x in [*song["tracks"], *(song.get("groups") or [])])
    lo, hi = (clock.seconds(span[0]), clock.seconds(span[1])) if span and kind != "arrangement" else (0.0, float("inf"))
    woken = ((proposal or {}).get("target") or {}).get("track_id")          # Vorgeschlagene Noten wecken ihre stumme Spur.
    found: dict[str, None] = {}
    for t in song["tracks"]:
        if kind != "mix" and not keyed and t["id"] != woken and why_silent(song, t):
            continue
        clips = t["clips"] if t["kind"] == "audio" else []
        found.update((c["source_rel"], None) for c in clips if c["t_start"] < hi + 1 and clip_end(c) > lo - 1)
        found.update((pad["source_rel"], None) for pad in (t.get("pads") or {}).values() if pad)
    return list(found)


def _open_sound(project_id: str, rel: str) -> BinaryIO | None:
    """``None``: gibt es nicht, ist kein Audio oder zu groß"""
    if not storage.audio_ext(rel):
        return None
    try:
        file = (recordings.open_audio if storage.leads_to_recording(project_id, rel) else storage.open_inside)(project_id, rel)
    except (OSError, ValueError):
        return None
    if os.fstat(file.fileno()).st_size <= MAX_SOUND_BYTES:
        return file
    file.close()
    return None


async def _unpack(source: BinaryIO, target: BinaryIO, room: int) -> Sound | None:
    """Entpackt wie der Browser: gleiche Rate, nichts verschoben. ``None``: nicht lesbar oder zu lang"""
    info = await probe_any(source)
    if info is None or info["duration"] > MAX_SOUND_S or info["channels"] < 1:
        return None
    channels = min(2, info["channels"])
    if info["duration"] * SAMPLE_RATE * channels * 4 > room:
        raise RenderFailed("sounds_too_large")
    try:
        code, _ = await run(
            "ffmpeg", "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-format_whitelist", FORMATS, "-i", f"file:{reopen(source)}",
            "-map", "0:a:0", "-t", str(MAX_SOUND_S + 1), "-ac", str(channels), "-ar", str(SAMPLE_RATE), "-f", "f32le", f"file:{reopen(target)}",
            files=(source, target), background=True)
    except TimeoutError:
        return None
    frames = os.fstat(target.fileno()).st_size // (4 * channels)
    return Sound(target, frames, channels) if code == 0 and frames else None


async def _to_mp3(raw: BinaryIO, target: BinaryIO, sound: Rendered, cut: bool) -> None:
    """``cut``: Der Bereich endet mitten im Song, ohne kurzes Ausblenden knackt es."""
    filters = [f"volume={_PEAK / sound.peak:.6f}"] if sound.peak > _PEAK else []
    filters += [f"afade=t=out:st={max(0.0, sound.seconds - _FADE_S):.4f}:d={_FADE_S}"] if cut else []
    try:
        code, _ = await run(
            "ffmpeg", "-v", "error", "-nostdin", "-y", "-protocol_whitelist", "file", "-f", "f32le", "-ar", str(SAMPLE_RATE), "-ac", "2",
            "-i", f"file:{reopen(raw)}", *(["-af", ",".join(filters)] if filters else []), "-map_metadata", "-1", "-c:a", "libmp3lame",
            "-b:a", "192k", "-f", "mp3", f"file:{reopen(target)}", files=(raw, target), background=True)
    except TimeoutError as e:
        raise RenderFailed("output_failed") from e
    info = await probe_open(target, "mp3") if code == 0 else None
    if info is None or abs(info["duration"] - sound.seconds) > 0.2:
        raise RenderFailed("output_failed")


def _publish(shelf: Folder, mp3: BinaryIO) -> str:
    name = f"{storage.new_id()}.mp3"
    mp3.seek(0)
    shelf.replace(name, mp3.read())          # höchstens 10 Minuten, also 15 MB
    old = sorted(((shelf.changed(n) or 0, n) for n in shelf.names() if n != name and n.endswith(".mp3")), reverse=True)
    for _, n in old[KEEP - 1:]:
        shelf.remove(n)
    return name


async def _make(project_id: str, song: dict, proposal: dict | None, span: tuple[int, int] | None) -> Preview:
    with ExitStack() as opened:
        rels = _sources(song, proposal, span)
        if len(rels) > MAX_SOUNDS:
            raise RenderFailed("sounds_too_large")
        recorded = any(storage.leads_to_recording(project_id, rel) for rel in rels)
        shelf = opened.enter_context(_shelf(project_id, recorded))
        space = os.fstatvfs(shelf.fileno())
        if space.f_bavail * space.f_frsize < KEEP_FREE_BYTES:
            raise RenderFailed("disk_full")
        banks: dict[str, BinaryIO] = {"builtin": opened.enter_context(soundfonts.BUILTIN.open("rb"))}
        for bank in {t["instrument"]["soundfont"] for t in song["tracks"] if t["kind"] == "midi"} - {"builtin"}:
            if found := await asyncio.to_thread(soundfonts.open_file, project_id, bank):
                banks[bank] = opened.enter_context(found[0])
        sounds, room = {}, MAX_SOUNDS_BYTES
        for rel in rels:
            source = await asyncio.to_thread(_open_sound, project_id, rel)
            if source is None:
                continue
            with source:
                sound = await _unpack(source, opened.enter_context(shelf.scratch()), room)
            if sound:
                sounds[rel] = sound
                room -= sound.frames * sound.channels * 4
        raw, mp3 = opened.enter_context(shelf.scratch()), opened.enter_context(shelf.scratch())
        rendered = await render_run.render(song, raw, proposal=proposal, span=span, banks=banks, sounds=sounds)
        await _to_mp3(raw, mp3, rendered, span is not None)
        folder = storage.workspace_root(project_id).joinpath(*(storage.RECORDINGS if recorded else ("tonstudio",)), FOLDER)
        return Preview(folder / await asyncio.to_thread(_publish, shelf, mp3), rendered, recorded)


async def make(project_id: str, song: dict, *, user: str, proposal: dict | None = None, span: tuple[int, int] | None = None) -> Preview:
    """``song`` und ``proposal`` sind schon geprüft. Immer nur eine Hörprobe zugleich, weitere warten. ``RenderFailed``, ``Busy``"""
    global _waiting
    if _users[user] >= MAX_PER_USER or _waiting >= MAX_WAITING:
        raise Busy(own=_users[user] >= MAX_PER_USER)
    _users[user] += 1
    try:
        _waiting += 1
        try:
            await _one.acquire()          # der Reihe nach
        finally:
            _waiting -= 1
        try:
            return await _limited(project_id, song, proposal, span)
        finally:
            _one.release()
    finally:
        _users[user] -= 1
        if not _users[user]:
            del _users[user]


async def _limited(project_id: str, song: dict, proposal: dict | None, span: tuple[int, int] | None) -> Preview:
    try:
        async with asyncio.timeout(TIMEOUT_S):
            return await _make(project_id, song, proposal, span)
    except TimeoutError as e:          # ist auch ein OSError
        raise RenderFailed("timeout") from e
    except OSError as e:
        raise RenderFailed("output_failed") from e
