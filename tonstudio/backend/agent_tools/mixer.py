"""Mischpult in Worten: Werte, Namen der Regler und welche davon die Automation bewegt."""
from __future__ import annotations

from ..mix_changes import CONTROLS, Value, value_now
from .foreign import ident, quote

LABELS = {"gain_db": "Lautstärke", "pan": "Panorama", "mute": "Stumm", "sends.reverb": "Hall", "sends.echo": "Echo"}
KINDS = {"track": "Spur", "group": "Gruppe", "master": "Summe"}
MAX_TARGETS_SHOWN = 12          # Ein Vorschlag darf über 100 Ziele nennen, eine Zeile soll kurz bleiben.


def value_text(control: str, value: Value) -> str:
    if control == "mute":
        return "an" if value else "aus"
    return f"{value:g} dB" if control == "gain_db" else f"{value:+g}" if control == "pan" and value else f"{value:g}"


def target_text(kind: str, item: dict | None) -> str:
    """Mit Namen, also nur für den gekennzeichneten Teil einer Antwort"""
    return KINDS[kind] if kind == "master" or item is None else f"{KINDS[kind]} {ident(item['id'])} {quote(item['name'], 60)}"


def moving(item: dict) -> dict[str, bool]:
    """Regler dieses Kanalzugs, die eine Automation haben → ob sie eingeschaltet ist"""
    return {c["param"]: c["on"] for c in item.get("automation") or [] if c["param"] in CONTROLS}


def channel_words(item: dict) -> list[str]:
    """Panorama, Hall, Echo und Automation, ohne Grundstellungen. Lautstärke, Stumm und Solo stehen für sich."""
    words = [f"{LABELS[c]} {value_text(c, value)}" for c in ("pan", "sends.reverb", "sends.echo") if (value := value_now(item, c))]
    curves = [LABELS[c] + ("" if on else " (ausgeschaltet)") for c, on in moving(item).items()]
    return [*words, *([f"Automation bewegt {' und '.join(curves)}"] if curves else [])]


def switch_words(item: dict) -> list[str]:
    return [word for word, on in (("STUMM", item["mute"]), ("SOLO", item["solo"])) if on]


def group_lines(song: dict) -> list[str]:
    """Gruppen und Summe. Ihre Lautstärke steht wie bei den Spuren immer da."""
    out = []
    for g in song.get("groups") or []:
        count = sum(t.get("group") == g["id"] for t in song["tracks"])
        out.append(f"Gruppe {ident(g['id'])} {quote(g['name'])}: " + ", ".join(
            [f"{count} Spuren", f"{value_now(g, 'gain_db'):g} dB", *channel_words(g), *switch_words(g)]))
    master = song["master"]
    return [*out, "Summe: " + ", ".join([f"{value_now(master, 'gain_db'):g} dB", *channel_words(master)])]


def mix_text(changes: list[dict]) -> str:
    """Ein vorgeschlagener Mix in einer Zeile"""
    parts = []
    for c in changes[:MAX_TARGETS_SHOWN]:
        values = ", ".join(f"{LABELS[n]} {value_text(n, v['after'])} statt {value_text(n, v['before'])}" for n, v in c["values"].items())
        parts.append(f"{KINDS[c['kind']]}{'' if c['id'] is None else ' ' + ident(c['id'])} {values}")
    more = f"; und {len(changes) - MAX_TARGETS_SHOWN} weitere" if len(changes) > MAX_TARGETS_SHOWN else ""
    return f"neuer Mix: {'; '.join(parts)}{more}"
