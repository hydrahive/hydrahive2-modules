"""Aufbau eines Songs als Textzeilen, eine je Spur, Abschnitt, Akkord, Block … Fremdtext geht immer durch ``quote``."""
from __future__ import annotations

from collections import Counter
from collections.abc import Callable, Iterable

from ..sounding import Bars, Clock, clip_end, song_end
from .foreign import ident, quote
from .mixer import channel_words, group_lines, mix_text, switch_words
from .names import GM_NAMES

LYRIC_CHUNK = 500
MAX_ORDER_SHOWN = 40          # Ein Ablauf darf 200 Abschnitte nennen, eine Zeile soll kurz bleiben.


def duration(seconds: float) -> str:
    minutes, rest = divmod(round(seconds), 60)
    return f"{minutes}:{rest:02d}"


def summary(song: dict) -> str:
    end, bars = song_end(song), Bars(song["signature_map"])
    first, tempi, meters = song["signature_map"][0], len(song["tempo_map"]) - 1, len(song["signature_map"]) - 1
    tonality = song.get("key")
    return ", ".join([
        f"{quote(song['title'])}", f"{song['tempo_map'][0]['bpm']:g} BPM" + (f" ({tempi} Tempowechsel)" if tempi else ""),
        f"{first['num']}/{first['den']}" + (f" ({meters} Taktwechsel)" if meters else ""),
        f"Tonart {quote(tonality)}" if tonality else "ohne Tonart",
        f"{bars.count(end)} Takte ({duration(Clock(song['tempo_map']).seconds(end))})", f"{len(song['tracks'])} Spuren"])


def is_state(patterns: dict, part: dict) -> bool:
    """Technischer Block des Songablaufs, nur mit Reglerständen (frontend/edit/seamState.ts)"""
    pattern = patterns.get(part["pattern_id"])
    return (part["id"].startswith("state") and part["id"][5:].isdecimal() and not part["mute"] and part["length"] == 1
            and bool(pattern) and pattern["length"] == 1 and not pattern["notes"])


def _tracks(song: dict) -> Iterable[str]:
    groups = {g["id"]: g for g in song.get("groups") or []}
    for t in song["tracks"]:
        words = [f"Rolle {t['role']}", f"{t['gain_db']:g} dB"]
        if t["kind"] == "midi":
            i = t["instrument"]
            sound = "eigene Klangbank" if i["soundfont"] != "builtin" else GM_NAMES[i["program"]] if not i["drums"] else "eingebaut"
            words.insert(0, f"MIDI, {'Schlagzeug, ' if i['drums'] else ''}Klang {sound} (Programm {i['program'] + 1})")
            words.append(f"{len([p for p in t['parts'] if not is_state(song['patterns'], p)])} Blöcke")
            words += [f"{label} {t[name]:+g}{unit}" for name, label, unit in (
                ("transpose", "transponiert", " Halbtöne"), ("velocity_offset", "Anschlag", ""), ("delay_ms", "Zeitversatz", " ms")) if t[name]]
            words += [f"Plätze {', '.join(f'{slot}={ident(p)}' for slot, p in sorted(t['slots'].items()))}"] if t.get("slots") else []
            words += [f"eigene Samples auf {', '.join(sorted(t['pads'], key=int))}"] if t.get("pads") else []
        else:
            words.insert(0, "Audio")
            words.append(f"{len(t['clips'])} Clips")
        words += [*channel_words(t), *switch_words(t), *(["eingefroren"] if t.get("frozen") else [])]
        if group := groups.get(t.get("group")):
            words.append(f"Gruppe {ident(group['id'])} {quote(group['name'])}" + (" (stumm)" if group["mute"] else "") + (" (Solo)" if group["solo"] else ""))
        yield f"Spur {ident(t['id'])} {quote(t['name'])}: {', '.join(words)}"
    yield from group_lines(song)


def _sections(song: dict) -> Iterable[str]:
    bars = Bars(song["signature_map"])
    for s in song["sections"]:
        text = f", Liedtext-Teil {quote(s['lyrics_section'])}" if s.get("lyrics_section") else ""
        yield f"Abschnitt {ident(s['id'])} {quote(s['name'])} ({s['kind']}): {bars.text(s['tick_start'])} bis {bars.text(s['tick_end'])}{text}"


def _chords(song: dict) -> Iterable[str]:
    bars = Bars(song["signature_map"])
    return (f"Akkord {bars.text(c['tick'])} {quote(c['name'])}" for c in song["chords"])


def _tempo(song: dict) -> Iterable[str]:
    bars = Bars(song["signature_map"])
    for p in song["tempo_map"]:
        yield f"Tempo ab {bars.text(p['tick'])}: {p['bpm']:g} BPM" + (", gleitend bis zum nächsten" if p.get("ramp") else "")
    for p in song["signature_map"]:
        yield f"Takt ab {bars.text(p['tick'])}: {p['num']}/{p['den']}"


def _blocks(song: dict) -> Iterable[str]:
    bars, hidden = Bars(song["signature_map"]), 0
    for t in song["tracks"]:
        for p in t.get("parts") or []:
            if is_state(song["patterns"], p):
                hidden += 1
                continue
            length = (song["patterns"].get(p["pattern_id"]) or {"length": p["length"]})["length"]
            words = [f"Pattern {ident(p['pattern_id'])}"]
            words += [f"{p['length'] / length:.3g}-mal so lang wie das Pattern"] if p["length"] != length else []
            words += [f"beginnt {p['offset'] % length} Ticks im Pattern"] if p["offset"] % length else []
            words += ["STUMM"] if p["mute"] else []
            yield f"Block {ident(p['id'])} auf {ident(t['id'])}: {bars.text(p['tick_start'])} bis {bars.text(p['tick_start'] + p['length'])}, {', '.join(words)}"
        for c in t.get("clips") or []:
            yield f"Clip {ident(c['id'])} auf {ident(t['id'])}: {c['t_start']:.2f} s bis {clip_end(c):.2f} s, Datei {quote(c['source_rel'])}"
    if hidden:
        yield f"Dazu {hidden} technische Blöcke ohne Noten, die nur Reglerstände setzen."


def _patterns(song: dict) -> Iterable[str]:
    users = Counter(p["pattern_id"] for t in song["tracks"] for p in t.get("parts") or [])
    for pid, p in song["patterns"].items():
        grid = p["grid"]
        rows = grid.get("rows") or {}
        words = [f"{'Schlagzeug' if p['kind'] == 'drums' else 'Noten'}", f"{p['length']} Ticks lang", f"{len(p['notes'])} Noten",
                 f"{len(p['events'])} Regler-Ereignisse", f"{grid['steps']} Schritte", f"in {users[pid]} Blöcken"]
        words += [f"Swing {grid['swing'] * 100:g} %"] if grid["swing"] else []
        words += [f"{label} {', '.join(sorted(on, key=int))}" for label, on in (
            ("Zeilen stumm:", [r for r, x in rows.items() if x.get("mute")]), ("Zeilen Solo:", [r for r, x in rows.items() if x.get("solo")])) if on]
        yield f"Pattern {ident(pid)} {quote(p['name'])}: {', '.join(words)}"


def _texts(song: dict) -> Iterable[str]:
    """Herkunft und Texte aus der importierten Datei. ``score`` ist frei geformt, darum wird jede Form geprüft."""
    score, bars = song.get("score") or {}, Bars(song["signature_map"])
    for name, label in (("file_name", "Datei"), ("copyright", "Urheberhinweis")):
        if isinstance(score.get(name), str) and score[name]:
            yield f"{label} {quote(score[name], 2_000)}"
    texts = score.get("texts")
    for t in texts if isinstance(texts, list) else []:
        if isinstance(t, list) and len(t) == 3 and isinstance(t[0], int) and t[0] >= 0:
            yield f"Text {bars.text(t[0])} ({quote(t[1], 20)}): {quote(t[2])}"


def lyric_lines(text: str) -> list[str]:
    out = []
    for number, line in enumerate(text.split("\n") if text else [], 1):
        chunks = [line[i:i + LYRIC_CHUNK] for i in range(0, len(line), LYRIC_CHUNK)] or [""]
        out += [f"Liedtext {number}{'' if i == 0 else ' (weiter)'}: {quote(c, LYRIC_CHUNK)}" for i, c in enumerate(chunks)]
    return out


def proposal_lines(song: dict, found: list[dict]) -> list[str]:
    """Offene Vorschläge, kurz. Titel und Begründung hat ein Agent geschrieben, vielleicht nach fremden Texten: auch Fremdtext."""
    bars, out = Bars(song["signature_map"]), []
    for p in found:
        if p["state"] != "open":
            continue
        if p["kind"] == "arrangement":
            order = p["order"]
            more = f" und {len(order) - MAX_ORDER_SHOWN} weitere" if len(order) > MAX_ORDER_SHOWN else ""
            what = f"neuer Ablauf {', '.join(map(ident, order[:MAX_ORDER_SHOWN]))}{more}"
        elif p["kind"] == "lyrics":
            what = f"neuer Liedtext, {p['lines']} Zeilen statt bisher {p['lines_before']}"
        elif p["kind"] == "mix":
            what = mix_text(p["changes"])
        else:
            new = p["target"]["new_track"]
            where = f"neue Spur {quote(new['name'])}" if new else f"Spur {ident(p['target']['track_id'])}"
            what = f"{where}, {bars.text(p['tick_start'])} bis {bars.text(p['tick_start'] + p['length'])}, {p['notes']} Noten"
        out.append(f"Offener Vorschlag {p['id']} {quote(p['title'])} ({p['kind']}): {what}, Begründung {quote(p['reason'])}")
    return out


PARTS: dict[str, Callable[[dict], Iterable[str]]] = {
    "tracks": _tracks, "sections": _sections, "chords": _chords, "tempo": _tempo, "blocks": _blocks, "patterns": _patterns, "texts": _texts,
}
