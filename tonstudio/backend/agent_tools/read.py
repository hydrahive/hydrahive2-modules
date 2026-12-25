"""Die drei Lese-Werkzeuge. Gerechnet wird neben dem Event-Loop, große Songs brauchen eine Weile."""
from __future__ import annotations

import asyncio
import json
from collections.abc import Callable

from hydrahive.tools.base import Tool, ToolContext, ToolResult

from .. import lyrics, songs, storage
from ..sounding import Bars, TooMuch, place, song_end, why_silent
from .describe import PARTS, lyric_lines, summary
from .foreign import HINT, answer, ident, quote
from .names import sound_name
from .scope import Refused, load, project, whole

SONGS_PER_PAGE = 20
DEFAULT_BARS, MAX_BARS = 8, 64
MAX_OFFSET = 10_000_000
WHAT = ("all", *PARTS, "lyrics")


def _songs(args: dict, pid: str) -> str:
    offset = whole(args, "offset", 0, 0, MAX_OFFSET)
    listed = songs.list_songs(pid)
    folders = [d.name for d in storage.songs_dir(pid).iterdir() if storage.is_valid_id(d.name)]
    lines, page = [], listed[offset:offset + SONGS_PER_PAGE]
    for s in page:
        try:
            lines.append(f"Song {s['id']}: {summary(load(pid, s['id']))}")
        except (Refused, ArithmeticError, ValueError):          # ein kaputter Song verdeckt nicht die anderen
            lines.append(f"Song {s['id']}: Datei beschädigt, nicht lesbar")
    broken, end = len(folders) - len(listed), offset + len(page)
    head = [f"{len(listed)} Songs in diesem Projekt, zuletzt geänderte zuerst."
            + (f" {broken} weitere Ordner enthalten keinen lesbaren Song." if broken > 0 else "")]
    if end < len(listed):
        head.append(f"NICHT VOLLSTÄNDIG, gezeigt sind {offset + 1} bis {end}. Weiter mit tonstudio_songs(offset={end}).")
    return answer(head, lines, 0, "")


def _song(args: dict, pid: str) -> str:
    what, offset = args.get("what") or "all", whole(args, "offset", 0, 0, MAX_OFFSET)
    if what not in WHAT:
        raise Refused(f"what muss einer dieser Werte sein: {', '.join(WHAT)}.")
    song = load(pid, args.get("song_id"))
    head = [f"Song {song['id']}, Version {song['version']}. Stellen als Takt.Schlag.Tick, 480 Ticks sind eine Viertelnote."]
    lines = [f"Song {summary(song)}"] if what == "all" else []
    for name, describe in PARTS.items():
        if what in ("all", name):
            lines += describe(song)
    if what in ("all", "lyrics"):
        try:
            text = lyrics.peek(pid, song["id"]) or ""
        except (lyrics.LyricsUnreadable, OSError):
            text = ""
            head.append("Der Liedtext ist beschädigt und fehlt hier.")
        lines += lyric_lines(text)
    if not lines:
        head.append("Dazu enthält der Song nichts.")
    return answer(head, lines, offset, f'tonstudio_song(song_id="{song["id"]}", what="{what}", offset={{offset}})')


def _notes(args: dict, pid: str) -> str:
    first = whole(args, "from_bar", 1, 1, 10_000_000)
    last = whole(args, "to_bar", first + DEFAULT_BARS - 1, first, first + MAX_BARS - 1)
    offset, song = whole(args, "offset", 0, 0, MAX_OFFSET), load(pid, args.get("song_id"))
    track = next((t for t in song["tracks"] if args.get("track_id") in (t["id"], ident(t["id"]), json.loads(quote(t["id"])))), None)
    if track is None:
        raise Refused("Diese Spur gibt es in dem Song nicht. tonstudio_song mit what=\"tracks\" zeigt die Spuren mit ihrer ID.")
    if track["kind"] != "midi":
        raise Refused("Das ist eine Audio-Spur, sie hat keine Noten.")
    bars, drums, pads = Bars(song["signature_map"]), track["instrument"]["drums"], track.get("pads") or {}
    try:
        found = place(song["patterns"], track, bars.start(first), bars.start(last + 1))
    except TooMuch:
        raise Refused("In diesem Bereich klingen zu viele Noten für eine Anfrage. Wähle weniger Takte." if last > first else
                      "Schon in diesem einen Takt klingen zu viele Noten, um sie aufzuzählen.") from None
    lines = []
    for n in found.notes:
        flags = [f"Chance {n.chance * 100:g} %"] if n.chance < 1 else []
        flags += [f"Wirbel {n.strokes}"] if n.strokes > 1 else []
        flags += [f"Swing {n.swing * 100:g} %"] if n.swing else []
        flags += ["eigenes Sample"] if str(n.written) in pads else []
        lines.append(f"{bars.text(n.start)} {sound_name(n.pitch, drums)} {n.pitch} {n.end - n.start} {n.velocity}"
                     + (f" [{', '.join(flags)}]" if flags else ""))
    # Außerhalb der Kennzeichnung steht eine Kennung nur, wenn sie auch wie eine aussieht.
    shown = track["id"] if ident(track["id"]) == track["id"] else "<wie in diesem Aufruf>"
    head = [f"Spur {shown}, Takte {first} bis {last} (der Song hat {bars.count(song_end(song))}): {len(lines)} Noten, die dort beginnen.",
            "Je Zeile: Takt.Schlag.Tick, Klang, MIDI-Nummer, Länge in Ticks (480 = Viertel), Anschlag 1–127. Wiederholungen und "
            "Transponieren sind eingerechnet. Chance, Wirbel und Swing stehen dabei, sind aber nicht eingerechnet."]
    omitted = [f"{count} {label}" for count, label in (
        (found.muted_blocks, "stumme Blöcke"), (found.silent_rows, "Noten in stummen Zeilen"), (found.out_of_range, "Noten außerhalb des Tonumfangs")) if count]
    head += [f"Nicht dabei, weil unhörbar: {', '.join(omitted)}."] if omitted else []
    head += [reason] if (reason := why_silent(song, track)) else []
    call = f'tonstudio_notes(song_id="{song["id"]}", track_id="{shown}", from_bar={first}, to_bar={last}, offset={{offset}})'
    return answer(head, lines, offset, call)


def _run(read: Callable[[dict, str], str]):
    async def execute(args: dict, ctx: ToolContext) -> ToolResult:
        try:
            return ToolResult.ok(await asyncio.to_thread(lambda: read(args if isinstance(args, dict) else {}, project(ctx))))
        except Refused as e:
            return ToolResult.fail(str(e))
    return execute


def _tool(name: str, description: str, properties: dict, required: list[str], read: Callable[[dict, str], str]) -> Tool:
    schema = {"type": "object", "properties": properties, "required": required, "additionalProperties": False}
    return Tool(name=name, description=description, schema=schema, execute=_run(read), category="tonstudio", prompt_hint=HINT)


_SONG_ID = {"type": "string", "description": "ID des Songs (aus tonstudio_songs)."}
_OFFSET = {"type": "integer", "minimum": 0, "description": "Weiterlesen: Wert aus dem Hinweis der letzten Antwort. Standard 0."}
TOOLS = [
    _tool("tonstudio_songs", "Songs im Tonstudio dieses Projekts: ID, Titel, Tempo, Takt, Tonart, Länge, Spurzahl.", {"offset": _OFFSET}, [], _songs),
    _tool("tonstudio_song", "Aufbau eines Songs: Spuren mit Klang, Lautstärke und Stumm, Abschnitte, Akkorde, Tempo- und Taktwechsel, Blöcke, "
          "Patterns, Texte aus der Datei und Liedtext. Ändert nichts.",
          {"song_id": _SONG_ID, "what": {"type": "string", "enum": list(WHAT), "description": "Nur diesen Teil. Standard all."}, "offset": _OFFSET}, ["song_id"], _song),
    _tool("tonstudio_notes", "Noten einer MIDI-Spur in einem Taktbereich, so wie sie klingen: Blöcke wiederholt, transponiert, ohne Stummes. Ändert nichts.",
          {"song_id": _SONG_ID, "track_id": {"type": "string", "description": "ID der Spur (aus tonstudio_song)."},
           "from_bar": {"type": "integer", "minimum": 1, "description": "Erster Takt, Standard 1."},
           "to_bar": {"type": "integer", "minimum": 1, "description": f"Letzter Takt einschließlich, höchstens {MAX_BARS} Takte. Standard: {DEFAULT_BARS} Takte."},
           "offset": _OFFSET}, ["song_id", "track_id"], _notes),
]
