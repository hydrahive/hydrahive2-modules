"""tonstudio_propose_arrangement: neue Reihenfolge der Abschnitte als Vorschlag ablegen. Der Song ändert sich dabei nie."""
from __future__ import annotations

import json

from hydrahive.tools.base import ToolContext

from .. import songs
from ..proposal_model import MAX_ORDER
from ..song_model import check_limits
from ..song_model_base import MAX_TICK
from ..song_model_mix import mixed_channels
from ..sounding import Bars, Clock, song_end
from .build import tool
from .describe import duration, is_state
from .foreign import ident, quote
from .scope import Refused, load
from .shelf import REASON, SONG_ID, TITLE, heading, report, store

# Ausschnitt des Songs: Anfang und Ende in Ticks
Span = tuple[int, int]


def _sections(song: dict) -> list[dict]:
    """Abschnitte der Reihe nach. Umordnen lassen sie sich nur, wenn jede Stelle zu höchstens einem gehört."""
    found = sorted(song["sections"], key=lambda s: s["tick_start"])
    if not found:
        raise Refused("Der Song hat keine Abschnitte, es gibt also nichts umzuordnen. Abschnitte legt der Nutzer im Tonstudio über der "
                      "Zeitachse an.")
    if len({s["id"] for s in found}) < len(found) or any(b["tick_start"] < a["tick_end"] for a, b in zip(found, found[1:])):
        raise Refused("Abschnitte dieses Songs überlappen sich oder haben dieselbe ID. Der Nutzer muss das zuerst im Tonstudio bereinigen.")
    return found


def _order(value: object, sections: list[dict]) -> list[int]:
    """Stellen in ``sections``. Kennungen gelten auch so geschrieben, wie tonstudio_song sie zeigt."""
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_ORDER:
        raise Refused(f"order muss eine Liste mit 1 bis {MAX_ORDER} Abschnitts-IDs sein.")
    known = {name: i for i, s in enumerate(sections) for name in (json.loads(quote(s["id"])), ident(s["id"]))}
    known |= {s["id"]: i for i, s in enumerate(sections)}
    out = []
    for number, name in enumerate(value, 1):
        if not isinstance(name, str) or name not in known:
            raise Refused(f"order, Eintrag {number}: Diesen Abschnitt gibt es in dem Song nicht. tonstudio_song mit what=\"sections\" zeigt "
                          "die Abschnitte mit ihrer ID.")
        out.append(known[name])
    if out == list(range(len(sections))):
        raise Refused("Das ist der Ablauf, den der Song schon hat. Es wurde nichts abgelegt.")
    return out


def _spans(sections: list[dict]) -> list[Span]:
    """Was mit jedem Abschnitt wandert: er selbst und die Lücke bis zum nächsten (``withArrangement`` in frontend/edit/arrangement.ts)"""
    return [(s["tick_start"], after["tick_start"] if after else s["tick_end"]) for s, after in zip(sections, [*sections[1:], None])]


def _last_tick(song: dict) -> int:
    """Letzte Stelle, an der im Song etwas steht (``lastTick`` in frontend/edit/arrange.ts)"""
    owners = [*song["tracks"], *(song.get("groups") or []), song.get("master"), *mixed_channels(song.get("mixes"))]
    curves = [c for o in owners for c in (o or {}).get("automation") or []]
    texts = (song.get("score") or {}).get("texts")
    return max([song_end(song), *(s["tick_end"] for s in song["sections"]), *(p["tick"] for c in curves for p in c["points"]),
                *(p["tick"] for name in ("chords", "tempo_map", "signature_map") for p in song[name]),
                *(t[0] for t in (texts if isinstance(texts, list) else []) if isinstance(t, list) and t and isinstance(t[0], int))])


def _check_room(song: dict, spans: list[Span], order: list[int]) -> None:
    grown = sum(spans[i][1] - spans[i][0] for i in order) - sum(end - start for start, end in spans)
    if grown > 0 and _last_tick(song) + grown > MAX_TICK:
        raise Refused("Mit diesem Ablauf würde der Song zu lang. Nimm weniger Wiederholungen.")
    times = [order.count(i) for i in range(len(spans))]
    clock = Clock(song["tempo_map"])

    def copies(items: list[dict], start_of) -> list[dict]:
        """Was in einem Abschnitt beginnt, steht danach so oft da wie er. Angeschnittenes zählt der Browser beim Übernehmen."""
        out = []
        for item in items:
            at = start_of(item)
            out += [{}] * next((times[i] for i, (start, end) in enumerate(spans) if start <= at < end), 1)
        return out
    tracks = [{**t, "parts": copies([p for p in t["parts"] if not is_state(song["patterns"], p)], lambda p: p["tick_start"])} if t["kind"] == "midi" else
              {**t, "clips": copies(t["clips"], lambda c: clock.ticks(c["t_start"]))} for t in song["tracks"]]
    try:
        check_limits({**song, "tracks": tracks})
    except ValueError as e:          # eigene Meldung, nur Zahlen
        raise Refused(f"Mit diesem Ablauf passt der Song nicht mehr in seine Grenzen. {e}.") from e


def _outside(song: dict, sections: list[dict]) -> list[str]:
    """Was zu keinem Abschnitt gehört und was beim Übernehmen damit geschieht"""
    bars, first, last = Bars(song["signature_map"]), sections[0]["tick_start"], sections[-1]["tick_end"]
    out = [f"Vor dem ersten Abschnitt liegt noch 1.1.0 bis {bars.text(first)}. Das bleibt am Anfang."] if first else []
    gaps = [f"{bars.text(a['tick_end'])} bis {bars.text(b['tick_start'])}" for a, b in zip(sections, sections[1:]) if b["tick_start"] > a["tick_end"]]
    if gaps:
        more = f" und {len(gaps) - 10} weitere" if len(gaps) > 10 else ""
        out.append(f"Zwischen den Abschnitten gehören zu keinem: {', '.join(gaps[:10])}{more}. Jedes dieser Stücke hängt am Abschnitt davor: "
                   "Es wandert mit ihm, wiederholt sich mit ihm und fällt mit ihm weg.")
    if _last_tick(song) > last:
        out.append(f"Hinter dem letzten Abschnitt geht der Song ab {bars.text(last)} weiter. Das bleibt am Ende.")
    return out or ["Außerhalb der Abschnitte liegt nichts."]


def _propose(args: dict, pid: str, ctx: ToolContext) -> str:
    head = heading(args)
    with songs.LOCK:          # Abgelegt wird, was gerade gilt.
        song = load(pid, args.get("song_id"))
        sections = _sections(song)
        order, spans = _order(args.get("order"), sections), _spans(sections)
        _check_room(song, spans, order)
        made, count = store(pid, song, ctx, {
            **head, "kind": "arrangement", "order": [sections[i]["id"] for i in order],
            "sections": [{k: s[k] for k in ("id", "name", "tick_start", "tick_end")} for s in sections]})
    clock = Clock(song["tempo_map"])
    seconds = [clock.seconds(end) - clock.seconds(start) for start, end in spans]
    end = clock.seconds(max(song_end(song), sections[-1]["tick_end"]))
    dropped = len(sections) - len(set(order))
    remarks = [f"Der Song wäre danach {duration(end + sum(seconds[i] for i in order) - sum(seconds))} lang statt {duration(end)}."]
    remarks += [f"{dropped} von {len(sections)} Abschnitten kommen im neuen Ablauf nicht vor. Beim Übernehmen fällt ihr Inhalt auf allen Spuren "
                "weg, sag das dem Nutzer."] if dropped else []
    return report(made, f"neuer Ablauf mit {len(order)} Abschnitten", "der Ablauf sei schon geändert", [*remarks, *_outside(song, sections)], count)


PROPOSE_ARRANGEMENT = tool(
    "tonstudio_propose_arrangement",
    "Legt einen neuen Songablauf als Vorschlag ab: vorhandene Abschnitte in anderer Reihenfolge, wiederholt oder weggelassen. Alle Spuren, "
    "Akkorde und Tempi wandern mit. Der Song bleibt unverändert, der Mensch übernimmt oder verwirft im Tonstudio. Vorher den Song mit "
    "tonstudio_song lesen.",
    {"song_id": SONG_ID, "title": TITLE, "reason": REASON,
     "order": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": MAX_ORDER, "description":
               "IDs der Abschnitte (aus tonstudio_song) in der neuen Reihenfolge, der ganze Song von vorn bis hinten. Eine ID mehrfach = "
               "Abschnitt wiederholen, eine fehlende = Abschnitt weglassen."}},
    ["song_id", "title", "reason", "order"], _propose)
