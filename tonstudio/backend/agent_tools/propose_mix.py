"""tonstudio_propose_mix: neue Reglerstellungen als Vorschlag ablegen. Der Song ändert sich dabei nie."""
from __future__ import annotations

from hydrahive.tools.base import ToolContext

from .. import songs
from ..mix_changes import CONTROLS, MASTER_CONTROLS, MAX_CHANGES, fits, rounded, value_now
from ..song_model_automation import PARAMS
from ..sounding import silent_by_solo
from .build import tool
from .foreign import answer
from .mixer import LABELS, moving, target_text, value_text
from .scope import Refused, by_id, load
from .shelf import REASON, SONG_ID, TITLE, heading, named, report, store

MAX_NAMED = 8          # Mehr Zeilen je Hinweis zählt die Antwort nur.
TARGETS = ("track_id", "group_id", "master")
# Für den Agenten heißen Hall und Echo kurz „reverb“ und „echo“.
FIELDS = {control.rpartition(".")[2]: control for control in CONTROLS}


def _target(song: dict, change: dict, where: str) -> tuple[str, dict]:
    """Art des Ziels und der Kanalzug im Song"""
    given = [name for name in TARGETS if change.get(name) not in (None, False)]
    if len(given) != 1 or ("master" in given and change["master"] is not True):
        raise Refused(f"{where}: Gib genau ein Ziel an: track_id, group_id oder master=true.")
    if given == ["master"]:
        return "master", song["master"]
    kind, items = ("track", song["tracks"]) if given == ["track_id"] else ("group", song.get("groups") or [])
    found = by_id(items, change[given[0]])
    if found is None:
        raise Refused(f"{where}: Diese {'Spur' if kind == 'track' else 'Gruppe'} gibt es in dem Song nicht. tonstudio_song mit "
                      "what=\"tracks\" zeigt Spuren und Gruppen mit ihrer ID.")
    return kind, found


def _values(change: dict, kind: str, where: str) -> dict:
    """Gewünschte Werte, gerundet wie im Mischpult"""
    if set(change) - {*TARGETS, *FIELDS}:
        raise Refused(f"{where}: Vorschlagen lassen sich nur {', '.join(FIELDS)}. Effekte, Solo und Automation stellt der Nutzer selbst ein.")
    out = {}
    for name, control in FIELDS.items():
        value = change.get(name)
        if value is None:
            continue
        if kind == "master" and control not in MASTER_CONTROLS:
            raise Refused(f"{where}: Für die Summe lässt sich nur gain_db vorschlagen.")
        if not fits(control, value):
            allowed = "true oder false" if control == "mute" else "eine Zahl von {} bis {}".format(*PARAMS[control])
            raise Refused(f"{where}: {name} muss {allowed} sein.")
        out[control] = rounded(control, value)
    if not out:
        raise Refused(f"{where}: Es fehlt der neue Wert, möglich sind {', '.join(FIELDS)}.")
    return out


def _changes(song: dict, wanted: object) -> tuple[list[tuple[str, dict, dict]], list[str]]:
    """Was sich ändert: Art, Kanalzug und Werte vorher und nachher. Dazu Zeilen für alles, was schon so steht."""
    if not isinstance(wanted, list) or not 1 <= len(wanted) <= MAX_CHANGES:
        raise Refused(f"changes muss eine Liste mit 1 bis {MAX_CHANGES} Einträgen sein.")
    out, same, seen = [], [], set()
    for number, change in enumerate(wanted, 1):
        where = f"changes, Eintrag {number}"
        if not isinstance(change, dict):
            raise Refused(f"{where}: Das muss ein Objekt mit Ziel und neuen Werten sein.")
        kind, item = _target(song, change, where)
        if (kind, item.get("id")) in seen:
            raise Refused(f"{where}: Dieses Ziel kommt schon weiter oben vor. Nenne alle Werte eines Ziels in einem Eintrag.")
        seen.add((kind, item.get("id")))
        values = {}
        for control, after in _values(change, kind, where).items():
            before = value_now(item, control)
            # Ein krummer Wert aus einer Datei gilt gerundet als derselbe: Gelesen hat ihn der Agent auch nur gerundet.
            if after in (before, rounded(control, before)):
                same.append(f"{target_text(kind, item)}: {LABELS[control]} steht schon auf {value_text(control, after)}")
            else:
                values[control] = {"before": before, "after": after}
        if values:
            out.append((kind, item, values))
    if not out:
        raise Refused("Alle genannten Regler stehen schon so. Es wurde nichts abgelegt.")
    return out, same


def _remarks(song: dict, changes: list[tuple[str, dict, dict]], same: list[str]) -> tuple[list[str], list[str]]:
    """Was der Agent wissen sollte: eigene Sätze mit Zahlen, dazu Zeilen mit fremden Namen für den gekennzeichneten Teil"""
    curves = [f"{target_text(kind, item)}: Automation bewegt {LABELS[control]}"
              for kind, item, values in changes for control in values if moving(item).get(control)]
    silent = silent_by_solo(song)
    touched = sum(any(item is t for _, item, _ in changes) for t in silent)
    said = [f"{len(same)} der genannten Werte stehen schon so und fehlen im Vorschlag."] if same else []
    said += [f"{len(curves)} der vorgeschlagenen Regler bewegt eine eingeschaltete Automation. Dort gilt die Kurve, der neue Wert wirkt erst, "
             "wenn der Nutzer sie ausschaltet. Sag ihm das."] if curves else []
    said += [f"Wegen Solo schweigen gerade {len(silent)} Spuren, davon {touched} aus diesem Vorschlag. Wie der Mix im Ganzen klingt, ist erst "
             "ohne Solo zu hören."] if silent else []
    return said, [*named(same, MAX_NAMED), *named(curves, MAX_NAMED),
                  *named([f"{target_text('track', t)} schweigt wegen Solo" for t in silent], MAX_NAMED)]


def _propose(args: dict, pid: str, ctx: ToolContext) -> str:
    head = heading(args)
    with songs.LOCK:          # „Vorher“ ist, was gerade gilt.
        song = load(pid, args.get("song_id"))
        changes, same = _changes(song, args.get("changes"))
        made, count = store(pid, song, ctx, {**head, "kind": "mix", "changes": [
            {"kind": kind, "id": item.get("id") if kind != "master" else None, "values": values} for kind, item, values in changes]})
    said, lines = _remarks(song, changes, same)
    total = sum(len(values) for _, _, values in changes)
    told = report(made, f"neuer Mix, Regler: {total}, Spuren, Gruppen und Summe zusammen: {len(changes)}", "der Mix sei schon geändert", said, count)
    return answer([told], lines, 0, "") if lines else told


def _number(control: str, text: str) -> dict:
    low, high = PARAMS[control]
    return {"type": "number", "minimum": low, "maximum": high, "description": text}


PROPOSE_MIX = tool(
    "tonstudio_propose_mix",
    "Legt neue Einstellungen des Mischpults als Vorschlag zu einem Song ab: Lautstärke, Panorama, Stumm, Hall und Echo je Spur und Gruppe, dazu "
    "die Lautstärke der Summe. Der Song bleibt unverändert, der Mensch übernimmt oder verwirft im Tonstudio. Vorher den jetzigen Mix mit "
    "tonstudio_song (what=\"tracks\") lesen.",
    {"song_id": SONG_ID, "title": TITLE, "reason": REASON,
     "changes": {"type": "array", "minItems": 1, "maxItems": MAX_CHANGES, "description":
                 "Ein Eintrag je Ziel, mit genau einem von track_id, group_id oder master. Nenne nur Regler, die sich ändern sollen, alle anderen "
                 "bleiben.",
                 "items": {"type": "object", "additionalProperties": False, "properties": {
                     "track_id": {"type": "string", "description": "Spur (aus tonstudio_song)."},
                     "group_id": {"type": "string", "description": "Gruppe (aus tonstudio_song)."},
                     "master": {"type": "boolean", "description": "true = die Summe, dort gibt es nur gain_db."},
                     "gain_db": _number("gain_db", "Neue Lautstärke in dB, nicht der Unterschied. 0 = unverändert laut. Auf 0,1 gerundet."),
                     "pan": _number("pan", "-1 = ganz links, 0 = Mitte, 1 = ganz rechts. Auf 0,01 gerundet."),
                     "mute": {"type": "boolean", "description": "true = stumm, false = zu hören."},
                     "reverb": _number("sends.reverb", "Anteil für den Hall, 0 = keiner."),
                     "echo": _number("sends.echo", "Anteil für das Echo, 0 = keiner.")}}}},
    ["song_id", "title", "reason", "changes"], _propose)
