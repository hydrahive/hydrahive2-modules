"""Songs anlegen, lesen, speichern (mit Versionen), Papierkorb (SPEC.md §4, §5.1).

- Jedes Speichern mit Änderung erhöht ``version`` und legt den alten Stand unter ``versions/<n>.json`` ab.
  Alte Stände werden ausgedünnt (versions.py).
- Speichern mit veralteter ``expected_version`` → ``VersionConflict`` (Route: 409). Nichts wird still überschrieben.
- Unbekannte ``format_version`` → ``SongFormatError``. Kein Raten.
- v1-Songs werden beim Lesen angehoben, geschrieben wird erst beim Speichern. Der v1-Stand bleibt als Version.
- Schreiben atomar (tmp + replace), damit ein Absturz keine halbe Datei hinterlässt.
"""
from __future__ import annotations

import json
import shutil
import threading
from datetime import datetime, timezone
from pathlib import Path

from . import soundfonts, storage, versions
from .nofollow import replace_file
from .song_migrate import upgrade
from .song_model import FORMAT, FORMAT_VERSION, OPTIONAL_FIELDS, SongFormatError, SongIn
from .source_check import check_sources

_READABLE = (1, FORMAT_VERSION)
_SERVER_FIELDS = ("id", "format", "format_version", "version", "created_at", "updated_at")


# Lesen, Vergleichen und Schreiben gehören zusammen: Routen laufen in mehreren Threads, und zwei Speicher-Vorgänge mit
# derselben ``expected_version`` dürfen nicht beide durchkommen.
LOCK = threading.RLock()


class VersionConflict(RuntimeError):
    def __init__(self, current: int):
        super().__init__(f"Song wurde inzwischen geändert (Version {current})")
        self.current = current


class SoundfontMissing(RuntimeError):
    """Spuren benutzen eine Klangbank, die es im Projekt nicht gibt."""
    def __init__(self, tracks: list[str]):
        self.tracks = ", ".join(tracks[:10]) + (" …" if len(tracks) > 10 else "")
        super().__init__(f"Klangbank fehlt für: {self.tracks}")


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _dir(project_id: str, song_id: str, *, trash: bool = False) -> Path | None:
    if not storage.is_valid_id(song_id):
        return None
    base = storage.trash_dir(project_id) if trash else storage.songs_dir(project_id)
    return base / song_id


def _check_format(data: dict) -> None:
    if data.get("format") != FORMAT or data.get("format_version") not in _READABLE:
        raise SongFormatError(f"Unbekanntes Song-Format: {data.get('format')} v{data.get('format_version')}")


def _load(d: Path) -> dict | None:
    """song.json, wie sie auf der Platte liegt (v1 oder v2)."""
    f = d / "song.json"
    try:
        data = json.loads(storage.read_own(f).decode())
    except FileNotFoundError:
        return None
    except (ValueError, RecursionError) as e:
        raise SongFormatError("Die Song-Datei ist nicht lesbar") from e
    if not isinstance(data, dict):
        raise SongFormatError("Die Song-Datei ist nicht lesbar")
    _check_format(data)
    return data


def _snapshot(d: Path, version: int) -> None:
    """Aktuellen Stand unverändert als Version ablegen (Byte für Byte, damit auch v1 v1 bleibt)."""
    target = d / "versions" / f"{version}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    replace_file(target, storage.read_own(d / "song.json"))


def _normalize(body: dict) -> dict:
    """Client-Daten prüfen und auf das Modell bringen (unbekannte Felder fallen weg)."""
    clean = {k: v for k, v in (body or {}).items() if k not in _SERVER_FIELDS}
    # mode="json": Tupel (Noten) werden Listen wie in der Datei, sonst wäre jeder unveränderte Song „geändert“
    return SongIn.model_validate(clean).model_dump(mode="json")


def _apply_display_values(body: dict, current: dict) -> dict:
    """Ändert ein Client nur ``bpm`` oder ``time_signature`` und schickt die Karte unverändert mit, gilt die Änderung
    für den ersten Karteneintrag. Sonst würde die alte Karte sie still zurücknehmen."""
    out = dict(body or {})
    for key, map_key in (("bpm", "tempo_map"), ("time_signature", "signature_map")):
        if out.get(key) not in (None, current[key]) and out.get(map_key) == current[map_key]:
            first = _normalize({key: out[key]})[map_key][0]
            out[map_key] = [{**current[map_key][0], **first}, *current[map_key][1:]]     # eine Rampe bleibt
    return out


def _without_soundfont(project_id: str, content: dict) -> list[dict]:
    """Spuren, deren Klangbank es im Projekt nicht gibt."""
    midi = [t for t in content["tracks"] if t["kind"] == "midi"]
    missing = {s for s in {t["instrument"]["soundfont"] for t in midi} - {"builtin"}
               if soundfonts.find(project_id, s) is None}
    return [t for t in midi if t["instrument"]["soundfont"] in missing]


def _check_soundfonts(project_id: str, content: dict) -> None:
    if tracks := _without_soundfont(project_id, content):
        raise SoundfontMissing([t["name"] or t["id"] for t in tracks])


def create(project_id: str, body: dict) -> dict:
    song_id = storage.new_id()
    now = _now()
    song = {"format": FORMAT, "format_version": FORMAT_VERSION, "id": song_id, "version": 1,
            "created_at": now, "updated_at": now, **_normalize(body)}
    with LOCK:                      # sonst könnte die Klangbank zwischen Prüfen und Schreiben gelöscht werden
        _check_soundfonts(project_id, song)
        storage.write_json(storage.songs_dir(project_id) / song_id / "song.json", song)
    return song


def get(project_id: str, song_id: str) -> dict | None:
    d = _dir(project_id, song_id)
    stored = _load(d) if d else None
    return upgrade(stored) if stored else None


def save(project_id: str, song_id: str, body: dict, *, expected_version: int) -> dict | None:
    with LOCK:
        d = _dir(project_id, song_id)
        stored = _load(d) if d else None
        if stored is None:
            return None
        current = upgrade(stored)
        if int(expected_version) != int(current["version"]):
            raise VersionConflict(int(current["version"]))
        content = _normalize(_apply_display_values(body, current))
        # Was der neue Stand weglässt, darf nicht aus dem alten stehen bleiben (z. B. die letzte Gruppe).
        gone = [k for k in OPTIONAL_FIELDS if k in current and k not in content]
        if current is stored and not gone and all(current.get(k) == v for k, v in content.items()):
            return current
        _check_soundfonts(project_id, content)
        _snapshot(d, int(current["version"]))
        song = {**current, **content, "version": int(current["version"]) + 1, "updated_at": _now()}
        for k in gone:
            del song[k]
        storage.write_json(d / "song.json", song)
        versions.prune(d)
        return song


def list_versions(project_id: str, song_id: str) -> list[dict]:
    d = _dir(project_id, song_id)
    stored = _load(d) if d else None
    return versions.listing(d, stored) if stored else []


def label_version(project_id: str, song_id: str, version: int, name: str) -> bool:
    """Stand benennen (auch den aktuellen). ``False``, wenn es ihn nicht gibt."""
    with LOCK:
        d = _dir(project_id, song_id)
        stored = _load(d) if d else None
        if stored is None or version not in (int(stored["version"]), *versions.numbers(d)):
            return False
        versions.set_label(d, version, name)
        return True


def restore_version(project_id: str, song_id: str, version: int, *, expected_version: int) -> dict | None:
    """Alten Stand als NEUE Version speichern. ``None``, wenn es Song oder Stand nicht gibt.

    Spuren, deren Klangbank inzwischen gelöscht ist, bekommen die mitgelieferte: Eine neu hochgeladene hätte eine
    andere ID, der Stand käme sonst nie zurück. Ihre Namen stehen in der Antwort unter ``soundfonts_replaced``."""
    with LOCK:
        d = _dir(project_id, song_id)
        stored = _load(d) if d else None
        if stored is None:
            return None
        old = stored if version == int(stored["version"]) else versions.read(d, version)
        if old is None:
            return None
        _check_format(old)
        content = _normalize(upgrade(old))
        check_sources(project_id, content)       # der Stand kann älter als die Prüfung oder von Hand geändert sein
        replaced = _without_soundfont(project_id, content)
        for t in replaced:
            t["instrument"]["soundfont"] = "builtin"
        song = save(project_id, song_id, content, expected_version=expected_version)
        if song and replaced:
            return {**song, "soundfonts_replaced": [t["name"] or t["id"] for t in replaced]}
        return song


def _summaries(base: Path) -> list[dict]:
    out = []
    for d in base.iterdir():
        if not (d.is_dir() and storage.is_valid_id(d.name)):
            continue
        try:
            s = _load(d)
        except (SongFormatError, OSError):
            continue
        if s:
            # Der Ordner heißt wie der Song. Was in einer von Hand geänderten Datei steht, kann alles sein.
            tracks = s.get("tracks")
            out.append({k: s.get(k) for k in ("title", "version", "bpm", "key", "updated_at", "created_at")}
                       | {"id": d.name, "tracks": len(tracks) if isinstance(tracks, list) else 0})
    out.sort(key=lambda x: (str(x.get("updated_at") or ""), x["id"]), reverse=True)
    return out


def list_songs(project_id: str) -> list[dict]:
    return _summaries(storage.songs_dir(project_id))


def list_trash(project_id: str) -> list[dict]:
    return _summaries(storage.trash_dir(project_id))


def _move(project_id: str, song_id: str, *, to_trash: bool) -> bool:
    src = _dir(project_id, song_id, trash=not to_trash)
    dst = _dir(project_id, song_id, trash=to_trash)
    with LOCK:
        if not src or not dst or not (src / "song.json").is_file() or dst.exists():
            return False
        shutil.move(str(src), str(dst))
        return True


def trash(project_id: str, song_id: str) -> bool:
    return _move(project_id, song_id, to_trash=True)


def restore(project_id: str, song_id: str) -> bool:
    return _move(project_id, song_id, to_trash=False)
