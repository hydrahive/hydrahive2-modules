"""Songs anlegen, lesen, speichern (mit Versionen), Papierkorb (SPEC.md §4, §5.1).

- Jedes Speichern mit Änderung erhöht ``version`` und legt den alten Stand unter ``versions/<n>.json`` ab.
- Speichern mit veralteter ``expected_version`` → ``VersionConflict`` (Route: 409). Nichts wird still überschrieben.
- Unbekannte ``format_version`` → ``SongFormatError``. Kein Raten.
- v1-Songs werden beim Lesen angehoben, geschrieben wird erst beim Speichern. Der v1-Stand bleibt als Version.
- Schreiben atomar (tmp + replace), damit ein Absturz keine halbe Datei hinterlässt.
"""
from __future__ import annotations

import json
import shutil
from datetime import datetime, timezone
from pathlib import Path

from . import storage
from .song_migrate import upgrade
from .song_model import FORMAT, FORMAT_VERSION, SongIn

_READABLE = (1, FORMAT_VERSION)
_SERVER_FIELDS = ("id", "format", "format_version", "version", "created_at", "updated_at")


class SongFormatError(ValueError):
    """song.json hat ein Format, das dieses Modul nicht kennt."""


class VersionConflict(RuntimeError):
    def __init__(self, current: int):
        super().__init__(f"Song wurde inzwischen geändert (Version {current})")
        self.current = current


def _now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _dir(project_id: str, song_id: str, *, trash: bool = False) -> Path | None:
    if not storage.is_valid_id(song_id):
        return None
    base = storage.trash_dir(project_id) if trash else storage.songs_dir(project_id)
    return base / song_id


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), "utf-8")
    tmp.replace(path)


def _load(d: Path) -> dict | None:
    """song.json, wie sie auf der Platte liegt (v1 oder v2)."""
    f = d / "song.json"
    if not f.is_file():
        return None
    data = json.loads(f.read_text("utf-8"))
    if data.get("format") != FORMAT or data.get("format_version") not in _READABLE:
        raise SongFormatError(f"Unbekanntes Song-Format: {data.get('format')} v{data.get('format_version')}")
    return data


def _snapshot(d: Path, version: int) -> None:
    """Aktuellen Stand unverändert als Version ablegen (Byte für Byte, damit auch v1 v1 bleibt)."""
    target = d / "versions" / f"{version}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_suffix(".tmp")
    shutil.copyfile(d / "song.json", tmp)
    tmp.replace(target)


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
            out[map_key] = [first, *current[map_key][1:]]
    return out


def create(project_id: str, body: dict) -> dict:
    song_id = storage.new_id()
    now = _now()
    song = {"format": FORMAT, "format_version": FORMAT_VERSION, "id": song_id, "version": 1,
            "created_at": now, "updated_at": now, **_normalize(body)}
    _write_json(storage.songs_dir(project_id) / song_id / "song.json", song)
    return song


def get(project_id: str, song_id: str) -> dict | None:
    d = _dir(project_id, song_id)
    stored = _load(d) if d else None
    return upgrade(stored) if stored else None


def save(project_id: str, song_id: str, body: dict, *, expected_version: int) -> dict | None:
    d = _dir(project_id, song_id)
    stored = _load(d) if d else None
    if stored is None:
        return None
    current = upgrade(stored)
    if int(expected_version) != int(current["version"]):
        raise VersionConflict(int(current["version"]))
    content = _normalize(_apply_display_values(body, current))
    if current is stored and all(current.get(k) == v for k, v in content.items()):
        return current
    _snapshot(d, int(current["version"]))
    song = {**current, **content, "version": int(current["version"]) + 1, "updated_at": _now()}
    _write_json(d / "song.json", song)
    return song


def _summaries(base: Path) -> list[dict]:
    out = []
    for d in base.iterdir():
        if not (d.is_dir() and storage.is_valid_id(d.name)):
            continue
        try:
            s = _load(d)
        except (SongFormatError, json.JSONDecodeError, OSError):
            continue
        if s:
            out.append({k: s.get(k) for k in ("id", "title", "version", "bpm", "key", "updated_at", "created_at")}
                       | {"tracks": len(s.get("tracks") or [])})
    out.sort(key=lambda x: (x.get("updated_at") or "", x["id"]), reverse=True)
    return out


def list_songs(project_id: str) -> list[dict]:
    return _summaries(storage.songs_dir(project_id))


def list_trash(project_id: str) -> list[dict]:
    return _summaries(storage.trash_dir(project_id))


def _move(project_id: str, song_id: str, *, to_trash: bool) -> bool:
    src = _dir(project_id, song_id, trash=not to_trash)
    dst = _dir(project_id, song_id, trash=to_trash)
    if not src or not dst or not (src / "song.json").is_file() or dst.exists():
        return False
    shutil.move(str(src), str(dst))
    return True


def trash(project_id: str, song_id: str) -> bool:
    return _move(project_id, song_id, to_trash=True)


def restore(project_id: str, song_id: str) -> bool:
    return _move(project_id, song_id, to_trash=False)
