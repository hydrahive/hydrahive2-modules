"""tonstudio_propose_lyrics: neuen Liedtext als Vorschlag ablegen. Der gespeicherte Liedtext ändert sich dabei nie."""
from __future__ import annotations

from hydrahive.tools.base import ToolContext

from .. import lyrics, songs
from ..lyric_marks import marks
from ..lyrics import MAX_LYRICS
from ..proposal_model import clean_lyrics, is_blank
from ..proposals import count_lines
from .build import tool
from .foreign import answer, ident, quote
from .scope import Refused, load
from .shelf import REASON, SONG_ID, TITLE, heading, report, store

MAX_NAMED = 15          # Mehr Marken und Abschnitte zählt die Antwort nur.


def _text(value: object) -> str:
    if not isinstance(value, str) or is_blank(value):
        raise Refused("text muss der ganze neue Liedtext sein, er darf nicht leer sein.")
    try:
        text = clean_lyrics(value)
        text.encode()
        return text
    except UnicodeEncodeError as e:
        raise Refused("text enthält Zeichen, die sich nicht speichern lassen.") from e
    except ValueError as e:
        raise Refused(f"text ist zu lang, erlaubt sind höchstens {MAX_LYRICS} Zeichen.") from e


def _before(pid: str, song_id: str) -> str:
    try:
        found = lyrics.peek(pid, song_id)
    except (lyrics.LyricsUnreadable, OSError) as e:
        raise Refused("Der gespeicherte Liedtext dieses Songs ist beschädigt und lässt sich nicht lesen. Es wurde nichts abgelegt, der "
                      "Nutzer muss ihn zuerst im Tonstudio in Ordnung bringen.") from e
    if found is None:
        raise Refused("Diesen Song gibt es in diesem Projekt nicht mehr.")
    return clean_lyrics(found)


def _named(lines: list[str]) -> list[str]:
    return [*lines[:MAX_NAMED], *([f"und {len(lines) - MAX_NAMED} weitere"] if len(lines) > MAX_NAMED else [])]


def _losses(song: dict, before: str, text: str) -> tuple[list[str], list[str]]:
    """Was mit dem neuen Text verloren geht: eigene Sätze mit Zahlen, dazu Zeilen mit fremden Namen für den gekennzeichneten Teil"""
    old, new = marks(before), marks(text)
    gone = [name for mark, name in old.items() if mark not in new]
    loose = [s for s in song["sections"] if s.get("lyrics_section") in old and s["lyrics_section"] not in new]
    said = [f"Marken, die es im neuen Text nicht mehr gibt: {len(gone)}."] if gone else []
    said += [f"Abschnitte des Songs, deren Liedtext-Teil dann fehlt: {len(loose)}. Der Nutzer muss sie nach dem Übernehmen neu zuordnen. "
             "Soll das nicht sein, lass die Marken stehen."] if loose else []
    return said, [*_named([f"Marke {quote(name, 90)} fällt weg" for name in gone]),
                  *_named([f"Abschnitt {ident(s['id'])} zeigt auf {quote(s['lyrics_section'], 90)}" for s in loose])]


def _propose(args: dict, pid: str, ctx: ToolContext) -> str:
    head, text = heading(args), _text(args.get("text"))
    with songs.LOCK:          # Abgelegt wird, was gerade gilt.
        song = load(pid, args.get("song_id"))
        before = _before(pid, song["id"])
        if text == before:
            raise Refused("Das ist der Liedtext, den der Song schon hat. Es wurde nichts abgelegt.")
        made, count = store(pid, song, ctx, {**head, "kind": "lyrics", "text": text, "before": before})
    said, lines = _losses(song, before, text)
    told = report(made, f"neuer Liedtext, {count_lines(text)} Zeilen statt bisher {count_lines(before)}", "der Liedtext sei schon geändert",
                  said, count, where="Am Liedtext")
    return answer([told], lines, 0, "") if lines else told


PROPOSE_LYRICS = tool(
    "tonstudio_propose_lyrics",
    "Legt einen neuen Liedtext als Vorschlag zu einem Song ab. Der gespeicherte Liedtext bleibt unverändert, der Mensch übernimmt oder "
    "verwirft im Tonstudio. Vorher den jetzigen Text mit tonstudio_song (what=\"lyrics\") lesen.",
    {"song_id": SONG_ID, "title": TITLE, "reason": REASON,
     "text": {"type": "string", "description":
              f"Der GANZE neue Liedtext, auch die Zeilen, die gleich bleiben, höchstens {MAX_LYRICS} Zeichen. Jede Marke wie [Verse 1] oder "
              "[Chorus] steht allein in ihrer Zeile. Abschnitte des Songs zeigen auf diese Marken: Lass vorhandene stehen."}},
    ["song_id", "title", "reason", "text"], _propose)
