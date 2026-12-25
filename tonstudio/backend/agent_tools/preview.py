"""tonstudio_preview: Der Server rechnet einen Song in Ton um, im Chat erscheint ein Player. Am Song ändert sich nichts."""
from __future__ import annotations

import asyncio
import re

from hydrahive.tools.base import ToolContext

from .. import preview, proposals
from ..render_run import RenderFailed
from ..song_migrate import FORMAT_VERSION
from ..sounding import Bars, play_end, why_silent
from .build import tool
from .scope import Refused, load, whole
from .shelf import SONG_ID

_MAX_BAR = 10_000_000
_ERRORS = {
    "empty": "In dem Song steht noch nichts, was klingen könnte.",
    "too_long": "Das ist zu lang, eine Hörprobe darf mit Ausklang höchstens 10 Minuten dauern. Wähle mit from_bar und to_bar weniger Takte.",
    "proposal_stale": "Der Vorschlag passt nicht mehr zum Song, wie er jetzt ist.",
    "bank_missing": "Eine Klangbank des Songs fehlt im Projekt{at}.",
    "bank_unreadable": "Eine Klangbank des Songs lässt sich nicht lesen{at}.",
    "sound_missing": "Eine Audiodatei des Songs fehlt, ist nicht lesbar oder zu groß{at}. Der Nutzer sieht im Tonstudio, welche.",
    "sound_unreadable": "Eine Audiodatei des Songs lässt sich nicht lesen{at}.",
    "sounds_too_large": "Die Audiodateien des Songs sind zusammen zu groß für eine Hörprobe. Weniger Takte helfen nur, wenn dort weniger davon klingen, und bei einem neuen Ablauf nicht.",
    "too_many_tracks": "Der Song hat zu viele Spuren für eine Hörprobe.",
    "too_many_events": "In dem Bereich klingen zu viele Noten für eine Hörprobe. Wähle weniger Takte.",
    "timeout": "Das Umrechnen hat zu lange gedauert. Wähle weniger Takte.",
    "disk_full": "Auf dem Server ist zu wenig Platz frei.",
    "unavailable": "Auf diesem Server lassen sich keine Hörproben rechnen: Node fehlt, oder das Modul ist unvollständig installiert.",
}
# Gründe für proposal_stale, Codes aus frontend/edit/errors.ts
_STALE = {
    "proposal_track": "Seine Spur gibt es nicht mehr.",
    "proposal_audio": "Seine Spur ist jetzt eine Audio-Spur.",
    "proposal_frozen": "Seine Spur ist eingefroren, der Nutzer muss sie zuerst auftauen.",
    "proposal_pitch": "Seine Spur ist inzwischen anders transponiert, mindestens ein Ton lässt sich dort nicht mehr spielen.",
    "proposal_sections": "Die Abschnitte des Songs stehen inzwischen anders.",
    "proposal_channel": "Eine Spur oder Gruppe, für die er gedacht war, gibt es nicht mehr.",
}
_OTHER = "Die Hörprobe ließ sich nicht rechnen. Im Tonstudio kann der Nutzer den Song weiter anhören."


def _message(e: RenderFailed) -> str:
    """Die Spur nur als Nummer: Namen und Kennungen sind Fremdtext."""
    if e.code == "proposal_stale":
        return f"{_ERRORS[e.code]} {_STALE.get(e.at, '')}".rstrip()
    found = re.match(r"song\.tracks\[(\d+)\]", e.at)
    return _ERRORS.get(e.code, _OTHER).replace("{at}", f" (Spur Nummer {int(found[1]) + 1} von oben)" if found else "")


def _proposal(pid: str, song_id: str, proposal_id: object) -> dict | None:
    if proposal_id is None:
        return None
    try:
        found = proposals.get(pid, song_id, proposal_id) if isinstance(proposal_id, str) else None
    except proposals.ProposalMissing:
        found = None
    except (proposals.ProposalsUnreadable, OSError) as e:
        raise Refused("Dieser Vorschlag ist beschädigt und lässt sich nicht lesen.") from e
    if found is None:
        raise Refused('Diesen Vorschlag gibt es zu dem Song nicht. tonstudio_song mit what="proposals" zeigt die offenen.')
    if found["kind"] == "lyrics":
        raise Refused("Ein Liedtext lässt sich nicht anhören, er ändert am Klang nichts.")
    if found["state"] == "accepted":
        raise Refused("Dieser Vorschlag ist schon übernommen. Lass proposal_id weg, dann klingt der Song, wie er jetzt ist.")
    return found


def _end(song: dict, proposal: dict | None) -> int:
    """Letzter Tick, an dem noch etwas stehen kann"""
    end, kind = play_end(song), (proposal or {}).get("kind")
    if kind == "arrangement":
        stood = proposal["sections"]
        after = {s["id"]: (stood[i + 1]["tick_start"] if i + 1 < len(stood) else s["tick_end"]) - s["tick_start"] for i, s in enumerate(stood)}
        return stood[0]["tick_start"] + sum(after.get(i, 0) for i in proposal["order"]) + max(0, end - stood[-1]["tick_end"])
    return max(end, proposal["tick_start"] + proposal["length"]) if proposal and kind != "mix" else end


def _span(args: dict, song: dict, proposal: dict | None) -> tuple[tuple[int, int] | None, str]:
    """Bereich in Ticks und wie er heißt"""
    if args.get("from_bar") is None and args.get("to_bar") is None:
        return None, "der ganze Song"
    first = whole(args, "from_bar", 1, 1, _MAX_BAR)
    bars, end = Bars(song["signature_map"]), _end(song, proposal)
    if proposal and proposal["kind"] == "arrangement":
        edges = [t for s in proposal["sections"] for t in (s["tick_start"], s["tick_end"])]
        if len(song["signature_map"]) > 1 or any(bars.at(t)[1:] != (1, 0) for t in edges):
            raise Refused("In diesem Song wechselt der Takt, oder Abschnitte beginnen mitten im Takt. Im neuen Ablauf lassen sich die Takte "
                          "deshalb nicht sicher zählen. Lass from_bar und to_bar weg.")
    count = bars.count(end)
    if first > count:
        raise Refused(f"So weit reicht der Song nicht, er hat {count} Takte.")
    last = min(whole(args, "to_bar", count, first, _MAX_BAR), count)
    return (bars.start(first), bars.start(last + 1)), f"Takte {first} bis {last}" if last > first else f"Takt {first}"


def _read(args: dict, pid: str) -> tuple[dict, dict | None, tuple[int, int] | None, str]:
    song = load(pid, args.get("song_id"))
    proposal = _proposal(pid, song["id"], args.get("proposal_id"))
    return {**song, "format": "hydrahive.song", "format_version": FORMAT_VERSION}, proposal, *_span(args, song, proposal)


async def _preview(args: dict, pid: str, ctx: ToolContext) -> dict:
    song, proposal, span, where = await asyncio.to_thread(_read, args, pid)
    try:
        made = await preview.make(pid, song, user=ctx.user_id, proposal=proposal, span=span)
    except preview.Busy as e:
        raise Refused("Für diesen Nutzer werden schon zwei Hörproben gerechnet. Warte, bis sie fertig sind." if e.own else
                      "Es werden gerade schon viele Hörproben gerechnet. Versuch es gleich noch einmal.") from None
    except RenderFailed as e:
        raise Refused(_message(e)) from e
    minutes, seconds = divmod(round(made.sound.seconds), 60)
    lines = [f"Hörprobe fertig: {where}, {minutes}:{seconds:02d} Minuten"
             + (f", mit dem Vorschlag {proposal['id']} darin" if proposal else "") + ". Der Nutzer sieht sie im Chat als Player.",
             "Am Song wurde NICHTS geändert" + (", der Vorschlag ist nicht übernommen" if proposal else "") + ". Du kannst nicht hören, wie "
             "sie klingt: Behaupte nichts darüber, frag den Nutzer."]
    target = next((t for t in song["tracks"] if t["id"] == proposal["target"]["track_id"]), None) if proposal and "target" in proposal else None
    if target and why_silent(song, target):
        lines.append("Die Spur des Vorschlags ist im Song gerade stumm. In der Hörprobe klingt sie, damit man ihn hört, im Song erst, wenn der Nutzer sie einschaltet.")
    if made.sound.silent:
        lines.append("ACHTUNG: In dem Bereich ist nichts zu hören. Vielleicht sind Spuren stumm, oder dort stehen keine Noten.")
    if made.sound.peak > 1:
        lines.append("Der Mix übersteuert. Die Hörprobe ist deshalb leiser gemacht, der Song nicht.")
    if made.recorded:
        lines.append("Darin steckt womöglich eine Aufnahme vom Mikrofon: Gib die Datei an keinen anderen Dienst weiter.")
    # Aus ``output_file`` macht der Kern den Player.
    return {"output_file": str(made.path), "info": " ".join(lines)}


PREVIEW = tool(
    "tonstudio_preview",
    "Rechnet einen Song oder einige Takte daraus in Ton um und zeigt dem Nutzer im Chat einen Player, auf Wunsch mit einem offenen Vorschlag "
    "darin (Noten, Ablauf oder Mix). Kostet nichts, dauert je nach Länge einige Sekunden, höchstens 10 Minuten Klang. Ändert am Song nichts.",
    {"song_id": SONG_ID,
     "proposal_id": {"type": "string", "description": "So klingt der Song mit diesem Vorschlag. Ohne: wie er jetzt ist."},
     "from_bar": {"type": "integer", "minimum": 1, "description": "Erster Takt. Ohne from_bar und to_bar kommt der ganze Song mit Ausklang."},
     "to_bar": {"type": "integer", "minimum": 1, "description": "Letzter Takt einschließlich. Bei einem vorgeschlagenen Ablauf zählen die Takte des neuen Ablaufs."}},
    ["song_id"], _preview)
