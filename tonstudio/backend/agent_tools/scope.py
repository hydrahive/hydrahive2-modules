"""Wer darf lesen, und was: immer nur das Projekt des Laufs, mit denselben Prüfungen wie die Routen."""
from __future__ import annotations

import json

from pydantic import ValidationError

from hydrahive.tools.base import ToolContext

from .. import songs, storage
from ..song_model import SongFormatError, SongIn
from .foreign import ident, quote

CAPABILITY = "module.tonstudio"
_SERVER_FIELDS = ("id", "format", "format_version", "version", "created_at", "updated_at")


class Refused(RuntimeError):
    """Meldung an den Agenten. Sie enthält nie Fremdtext und nichts über andere Projekte."""


def project(ctx: ToolContext) -> str:
    """Projekt des Laufs. Die Freigabe des Moduls prüft bei den Routen der Kern beim Einhängen, hier prüfen wir sie selbst."""
    pid = (ctx.project_id or "").strip()
    if not pid:
        raise Refused("Dieser Chat gehört zu keinem Projekt. Starte ihn aus dem Projekt, dessen Songs du lesen willst.")
    from hydrahive.access.check import can_use_as
    if not ctx.user_id or not can_use_as(ctx.user_id, CAPABILITY):
        raise Refused("Für das Tonstudio fehlt die Freigabe.")
    if not storage.is_project_id(pid) or not storage.user_can_access(ctx.user_id, pid):
        raise Refused("Kein Zugriff auf die Songs dieses Projekts.")
    return pid


def load(pid: str, song_id: object) -> dict:
    """Song, vollständig geprüft: Dateien im Projekt kann auch jemand von Hand geändert haben."""
    try:
        found = songs.get(pid, song_id) if isinstance(song_id, str) else None
        if found is None:
            raise Refused("Diesen Song gibt es in diesem Projekt nicht, oder er liegt im Papierkorb. tonstudio_songs listet die "
                          "vorhandenen.")
        song = SongIn.model_validate({k: v for k, v in found.items() if k not in _SERVER_FIELDS}).model_dump(mode="json")
    except (SongFormatError, ValidationError, OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError) as e:
        raise Refused("Die Datei dieses Songs ist beschädigt oder in einem unbekannten Format und lässt sich nicht lesen.") from e
    version = found.get("version")
    return {**song, "id": song_id, "version": version if isinstance(version, int) else 0}


def whole(args: dict, name: str, default: int, low: int, high: int) -> int:
    value = args.get(name)
    if value is None:
        return default
    if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
        raise Refused(f"{name} muss eine ganze Zahl von {low} bis {high} sein.")
    return value


def by_id(items: list[dict], wanted: object) -> dict | None:
    """Nach der Kennung, auch so geschrieben, wie tonstudio_song sie zeigt. Die genaue geht vor. ``Refused``: So geschrieben passen
    mehrere, etwa weil sie sich nur in unsichtbaren Zeichen unterscheiden. Geraten wird nicht."""
    exact = [x for x in items if x["id"] == wanted]
    found = exact or [x for x in items if wanted in (ident(x["id"]), json.loads(quote(x["id"])))]
    if len(found) > 1:
        raise Refused("Diese ID passt zu mehreren Spuren oder Gruppen des Songs. Der Nutzer muss das zuerst im Tonstudio bereinigen.")
    return found[0] if found else None


def find_track(song: dict, track_id: object) -> dict:
    """MIDI-Spur nach ihrer Kennung"""
    track = by_id(song["tracks"], track_id)
    if track is None:
        raise Refused("Diese Spur gibt es in dem Song nicht. tonstudio_song mit what=\"tracks\" zeigt die Spuren mit ihrer ID.")
    if track["kind"] != "midi":
        raise Refused("Das ist eine Audio-Spur, sie hat keine Noten.")
    return track
