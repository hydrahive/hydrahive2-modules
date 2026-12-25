"""tonstudio_propose_notes: Beat, Bass, Melodie oder Begleitung als Vorschlag ablegen. Der Song ändert sich dabei nie."""
from __future__ import annotations

from typing import get_args

from pydantic import ValidationError

from hydrahive.tools.base import ToolContext

from .. import proposals, songs
from ..proposal_model import MAX_NOTES, MAX_REASON, MAX_TITLE, Kind, one_line
from ..song_model import check_limits
from ..song_model_base import MAX_TICK
from ..sounding import Bars
from .build import tool
from .describe import is_state
from .note_lines import FORM, Line, parse
from .scope import Refused, find_track, load, whole

KINDS = get_args(Kind)
MAX_BARS, MAX_REPEAT = 64, 64
MAX_NOTES_TEXT = 400_000
COUNT_FROM = ("song", "proposal")
_NAMES = {"beat": "Beat", "bass": "Bass", "melody": "Melodie", "accompaniment": "Begleitung"}


def _text(value: object, name: str, most: int) -> str:
    text = one_line(value) if isinstance(value, str) else ""
    if not 1 <= len(text) <= most:
        raise Refused(f"{name} muss ein Text mit 1 bis {most} Zeichen sein.")
    return text


def _choice(value: object, name: str, allowed: tuple[str, ...]) -> str:
    if value not in allowed:
        raise Refused(f"{name} muss einer dieser Werte sein: {', '.join(allowed)}.")
    return str(value)


def _target(args: dict, song: dict, kind: str) -> tuple[dict, dict | None]:
    """Ziel für die Ablage und die vorhandene Spur, wenn es eine ist"""
    new = args.get("new_track")
    if (args.get("track_id") is None) == (new is None):
        raise Refused("Gib genau ein Ziel an: track_id für eine vorhandene Spur oder new_track für eine neue.")
    if new is None:
        track = find_track(song, args["track_id"])
        if (kind == "beat") != track["instrument"]["drums"] and not track.get("pads"):
            raise Refused("Ein Beat gehört auf eine Schlagzeug-Spur, alles andere auf eine Spur ohne Schlagzeug. Wähle eine "
                          "passende Spur oder schlage mit new_track eine neue vor.")
        return {"track_id": track["id"], "transpose": track["transpose"], "velocity_offset": track["velocity_offset"]}, track
    if not isinstance(new, dict):
        raise Refused("new_track muss ein Objekt mit name und program sein.")
    return {"new_track": {"name": _text(new.get("name"), "new_track.name", MAX_TITLE), "drums": kind == "beat",
                          "program": whole(new, "program", 1, 1, 128) - 1}}, None


def _steps(length: int) -> int:
    """Raster für den Beatcomputer: Sechzehntel, bei langen Patterns gröber"""
    step = 120
    while length / step > 256:
        step *= 2
    return max(1, round(length / step))


def _agent_name(ctx: ToolContext) -> str:
    from hydrahive.agents import config as agent_config
    agent = agent_config.get(ctx.agent_id) if ctx.agent_id else None
    return one_line(str((agent or {}).get("name") or "Agent"))[:200]


def _remarks(song: dict, track: dict | None, found, start: int, end: int, louder: int) -> list[str]:
    """Was der Agent wissen sollte, obwohl der Vorschlag abgelegt ist"""
    out = [f"{found.doubles} doppelte Noten an derselben Stelle zusammengefasst."] if found.doubles else []
    out += ["Swing-Angaben sind nicht übernommen: Schreib Noten dorthin, wo sie klingen sollen."] if found.swing else []
    out += [f"{louder} Anschläge liegen außerhalb dessen, was die Spur mit ihrem Anschlag-Versatz spielen kann, sie sind angepasst."] if louder else []
    late = sum(n.tick + n.length > end for n in found.notes)
    out += [f"{late} Noten sind länger als der Vorschlag und enden mit ihm."] if late else []
    if track:
        there = sum(p["tick_start"] < end and p["tick_start"] + p["length"] > start and not is_state(song["patterns"], p) for p in track["parts"])
        out += [f"Auf der Spur liegen dort schon {there} Blöcke. Der Vorschlag kommt dazu, er ersetzt sie nicht."] if there else []
        out += ["Die Spur ist eingefroren, zum Übernehmen muss der Nutzer sie auftauen."] if track.get("frozen") else []
    return out


def _propose(args: dict, pid: str, ctx: ToolContext) -> str:
    kind = _choice(args.get("kind"), "kind", KINDS)
    title, reason = _text(args.get("title"), "title", MAX_TITLE), _text(args.get("reason"), "reason", MAX_REASON)
    first = whole(args, "from_bar", 0, 1, 10_000_000)
    count, repeat = whole(args, "bars", 0, 1, MAX_BARS), whole(args, "repeat", 1, 1, MAX_REPEAT)
    if not first or not count:
        raise Refused("from_bar und bars fehlen: der erste Takt des Vorschlags und wie viele Takte die Noten lang sind.")
    relative = _choice(args.get("count_from") or "song", "count_from", COUNT_FROM) == "proposal"
    text = args.get("notes")
    if not isinstance(text, str) or len(text) > MAX_NOTES_TEXT:
        raise Refused(f"notes muss ein Text mit höchstens {MAX_NOTES_TEXT} Zeichen sein. {FORM}")

    with songs.LOCK:          # Sonst könnte sich der Takt ändern, während die Stellen ausgerechnet werden.
        song = load(pid, args.get("song_id"))
        target, track = _target(args, song, kind)
        bars = Bars(song["signature_map"])
        start = bars.start(first)
        length = bars.start(first + count) - start
        end = start + repeat * length
        if end > MAX_TICK:
            raise Refused("So weit hinten kann im Song nichts mehr stehen.")
        if any(bars.start(first + k * count) != start + k * length for k in range(1, repeat + 1)):
            raise Refused("In den wiederholten Takten wechselt die Taktart, die Wiederholung läge neben den Taktstrichen. Lass repeat "
                          "weg und schreib die Noten aus oder lege mehrere Vorschläge ab.")
        shift, offset, pads = target.get("transpose", 0), target.get("velocity_offset", 0), (track or {}).get("pads") or {}
        found = parse(text, bars, first, count, relative=relative, drums=kind == "beat", most=MAX_NOTES, playable=lambda pitch: (
            0 <= pitch - shift <= 127 and (0 <= pitch <= 127 or str(pitch - shift) in pads)))

        def written(n: Line) -> list:
            """So, dass die Note auf dieser Spur klingt wie geschrieben"""
            note = [n.tick - start, n.length, n.pitch - shift, min(127, max(1, n.velocity - offset))]
            return [*note, n.extra] if n.extra else note
        notes = [written(n) for n in found.notes]
        louder = sum(min(127, max(1, w[3] + offset)) != n.velocity for w, n in zip(notes, found.notes))
        pattern = {"name": title, "kind": "drums" if kind == "beat" else "notes", "length": length, "notes": notes,
                   "grid": {"steps": _steps(length), "swing": 0}}
        try:
            check_limits({**song, "patterns": {**song["patterns"], "\0": pattern},
                          "tracks": [*song["tracks"], {"parts": [{}]}] if track is None else
                          [{**t, "parts": [*t["parts"], {}]} if t is track else t for t in song["tracks"]]})
            made = proposals.create(pid, song["id"], {
                "kind": kind, "title": title, "reason": reason, "target": target, "tick_start": start, "length": end - start,
                "pattern": pattern, "song_version": song["version"],
                "origin": {"agent_id": ctx.agent_id or "", "agent": _agent_name(ctx), "session_id": ctx.session_id or "", "user": ctx.user_id}})
        except ValidationError as e:
            raise Refused("Der Vorschlag passt nicht in das Song-Format, es wurde nichts abgelegt.") from e
        except ValueError as e:          # eigene Meldung aus ``check_limits``, nur Zahlen
            raise Refused(f"Der Vorschlag passt nicht mehr in den Song. {e}.") from e
        except proposals.ProposalsFull as e:
            raise Refused(f"{e}. Bitte den Nutzer, im Tonstudio zuerst welche zu übernehmen oder zu verwerfen.") from e
        except (proposals.ProposalsUnreadable, OSError) as e:
            raise Refused("Die Ablage für Vorschläge dieses Songs ist beschädigt, es wurde nichts abgelegt.") from e
    if made is None:
        raise Refused("Diesen Song gibt es in diesem Projekt nicht mehr.")
    proposal, count_open = made
    times = f", {repeat}-mal hintereinander" if repeat > 1 else ""
    return "\n".join([
        f"Vorschlag {proposal['id']} abgelegt: {_NAMES[kind]}, Takte {first} bis {first + count - 1}{times}, {len(notes)} Noten, "
        f"{'neue Spur' if track is None else 'vorhandene Spur'}.",
        "Am Song wurde NICHTS geändert. Ob der Vorschlag übernommen oder verworfen wird, entscheidet der Mensch im Tonstudio. Sag "
        "nicht, die Noten seien schon im Song.", *_remarks(song, track, found, start, end, louder),
        f"Offene Vorschläge zu diesem Song: {count_open} von höchstens {proposals.MAX_OPEN}."])


PROPOSE_NOTES = tool(
    "tonstudio_propose_notes",
    "Legt Noten (Beat, Bass, Melodie oder Begleitung) als Vorschlag zu einem Song ab. Der Song bleibt unverändert, der Mensch "
    "übernimmt oder verwirft im Tonstudio. Vorher den Song mit tonstudio_song und tonstudio_notes lesen.",
    {"song_id": {"type": "string", "description": "ID des Songs (aus tonstudio_songs)."},
     "kind": {"type": "string", "enum": list(KINDS), "description": "beat = Schlagzeug, bass, melody = Melodie, accompaniment = Begleitung."},
     "title": {"type": "string", "description": f"Kurzer Name, höchstens {MAX_TITLE} Zeichen."},
     "reason": {"type": "string", "description": "Ein bis zwei Sätze für den Nutzer: was es ist und warum es passt."},
     "track_id": {"type": "string", "description": "Vorhandene MIDI-Spur (aus tonstudio_song). Entweder das oder new_track."},
     "new_track": {"type": "object", "additionalProperties": False, "required": ["name"], "description": "Neue Spur vorschlagen. Bei kind=beat wird es eine Schlagzeug-Spur.",
                   "properties": {"name": {"type": "string"}, "program": {"type": "integer", "minimum": 1, "maximum": 128, "description": "General-MIDI-Programm 1–128, etwa 34 = E-Bass. Standard 1."}}},
     "from_bar": {"type": "integer", "minimum": 1, "description": "Takt im Song, an dem der Vorschlag beginnt."},
     "bars": {"type": "integer", "minimum": 1, "maximum": MAX_BARS, "description": "So viele Takte sind die Noten lang."},
     "notes": {"type": "string", "description": f"{FORM} Schreibweise wie bei tonstudio_notes: Töne so, wie sie klingen sollen (F#3, C4 = MIDI 60, oder die MIDI-Nummer), "
               "beim Schlagzeug Namen wie Bassdrum, Snare, Hi-Hat geschlossen. Länge in Ticks: 480 Viertel, 240 Achtel, 120 Sechzehntel. Anschlag 1–127. Dahinter erlaubt: [Chance 50 %, Wirbel 4]."},
     "count_from": {"type": "string", "enum": list(COUNT_FROM), "description": "Wie die Takte in notes zählen: song = Takte des Songs (Standard), proposal = der erste Takt des Vorschlags ist 1."},
     "repeat": {"type": "integer", "minimum": 1, "maximum": MAX_REPEAT, "description": "So oft erklingen die Takte hintereinander, Standard 1."}},
    ["song_id", "kind", "title", "reason", "from_bar", "bars", "notes"], _propose)
