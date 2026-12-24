"""Aufnahmen vom Mikrofon annehmen: Bestellung, Grenzen, Verfall. Die Stücke selbst nimmt export_parts.py an.

    recordings/unfinished/<id>/    order.json und raw.pcm (s24le, verschachtelt, ohne Kopf)

Alles, was Ordner anlegt oder löscht, läuft wie bei den Exporten unter ``songs.LOCK``."""
from __future__ import annotations

import shutil
from collections.abc import Iterator
from typing import Literal, NamedTuple

from pydantic import Field

from . import exports, recordings, songs, storage
from .export_orders import Order
from .export_parts import Goal
from .export_places import UNFINISHED, read
from .exports import ExportError, size_text
from .nofollow import Folder, Untrusted
from .recordings import not_found

# Beide Grenzen stehen auch in frontend/core/recording.ts. Der Browser spielt Dateien bis 5:30 Minuten und 50 MB
# (engine/samples.ts), und FLAC wird bei Rauschen etwas größer als die Rohdaten.
MAX_SECONDS = 320
MAX_BYTES = 48_000_000
MAX_OPEN = 4                           # je Nutzer und Projekt: Die nächste Aufnahme darf beginnen, während die vorigen hochladen.
MAX_STORED = 500
MAX_STORED_BYTES = 20 * 1000 ** 3
RAW = "raw.pcm"


class RecordingOrder(Order):
    song_id: str = ""          # eine Aufnahme gehört dem Projekt
    format: Literal["flac"] = "flac"
    bits: Literal[24] = 24
    sample_rate: int = Field(ge=8000, le=96_000)
    channels: Literal[1, 2]

    @property
    def raw_names(self) -> list[str]:
        return [RAW]

    @property
    def frame_bytes(self) -> int:
        return 3 * self.channels


class Place(NamedTuple):
    own: Folder             # recordings/
    parent: Folder          # recordings/unfinished/
    folder: Folder          # die angefangene Aufnahme
    order: RecordingOrder | None


def _limit(order: RecordingOrder) -> ExportError | None:
    if order.frames > MAX_SECONDS * order.sample_rate:
        return ExportError(422, "recording_too_long", "Eine Aufnahme darf höchstens 5:20 Minuten lang sein.", max_seconds=MAX_SECONDS)
    if order.file_bytes > MAX_BYTES:
        seconds = MAX_BYTES // (order.frame_bytes * order.sample_rate)
        return ExportError(422, "recording_too_large", f"Mit {order.channels} Kanälen und {order.sample_rate} Hz darf eine Aufnahme "
                           f"höchstens {seconds} Sekunden lang sein.", max_seconds=seconds)
    return None


def _walk(own: Folder, only: str = "") -> Iterator[Place]:
    """Angefangene Aufnahmen oder nur die eine. Wer ihre Bestellung im Workspace vergrößert, kommt damit nicht weiter."""
    try:
        parent = own.sub(UNFINISHED)
    except FileNotFoundError:
        return
    for name in filter(storage.is_valid_id, [only] if only else parent.names()):
        try:
            folder = parent.sub(name)
        except FileNotFoundError:
            continue
        order = read(folder, "order.json", RecordingOrder)
        yield Place(own, parent, folder, order if order and _limit(order) is None else None)


def find(project_id: str, recording_id: str) -> Place | None:
    """Angefangene Aufnahme mit dieser Kennung"""
    if not storage.is_valid_id(recording_id):
        return None
    try:
        return next(_walk(recordings.shelf(project_id), recording_id), None)
    except FileNotFoundError:
        return None


def _discard(place: Place) -> None:
    recording_id = place.folder.name
    place.parent.remove(recording_id)
    names = place.own.names()
    if recordings.audio_name(recording_id) not in names and f"{recording_id}.json" in names:
        place.own.remove(f"{recording_id}.json")          # Rest eines Absturzes beim Fertigstellen


def _drop_expired(own: Folder) -> None:
    for place in _walk(own):
        if exports.expired(place.folder, place.order):
            try:
                _discard(place)
            except OSError:
                pass          # beim nächsten Mal wieder


def drop_expired(project_id: str) -> None:
    with songs.LOCK:
        try:
            _drop_expired(recordings.shelf(project_id))
        except FileNotFoundError:
            pass


def _check_space(own: Folder, order: RecordingOrder) -> None:
    running = [(p.folder, p.order) for p in _walk(own) if p.order]
    mine = [folder.name for folder, o in running if o.created_by == order.created_by]
    if len(mine) >= MAX_OPEN:
        raise ExportError(409, "recordings_open", f"Es sind schon {len(mine)} Aufnahmen von dir angefangen. Liegen gebliebene verfallen "
                          "nach 2 Stunden.", recording_ids=mine)
    stored = [own.size(name) or 0 for name in recordings.audio_files(own)]
    size = sum(stored) + sum(o.out_bytes for _, o in running) + order.out_bytes
    if len(stored) + len(running) >= MAX_STORED or size > MAX_STORED_BYTES:
        raise ExportError(409, "recordings_full", f"Dieses Projekt hat keinen Platz für eine weitere Aufnahme (höchstens {MAX_STORED} "
                          f"Aufnahmen und {size_text(MAX_STORED_BYTES)}). Bitte zuerst ältere löschen.")
    # Was angefangene Aufnahmen noch schreiben werden, ist schon vergeben.
    promised = sum(max(0, o.peak_bytes - (folder.size(RAW) or 0)) for folder, o in running)
    if shutil.disk_usage(own.fileno()).free < promised + order.peak_bytes + exports.KEEP_FREE_BYTES:
        raise ExportError(507, "disk_full", f"Auf dem Server ist zu wenig Platz frei. Diese Aufnahme braucht {size_text(order.peak_bytes)}.")


def begin(project_id: str, order: RecordingOrder) -> str:
    if too_big := _limit(order):
        raise too_big
    recording_id = storage.new_id()
    with songs.LOCK:
        try:
            own = recordings.shelf(project_id, make=True)
            _drop_expired(own)
            _check_space(own, order)
            with own.make(UNFINISHED).make(recording_id) as folder:
                folder.write("order.json", order.model_dump_json().encode())
        except Untrusted as e:
            raise ExportError(409, "recording_failed", "Der Ordner für Aufnahmen ist eine Verknüpfung.") from e
    return recording_id


class RecordingGoal(Goal):
    """Weiterführen kann eine Aufnahme nur, wer sie begonnen hat."""
    def open(self) -> tuple[Folder, RecordingOrder, str, int]:
        place = find(self.project_id, self.export_id)
        order = place.order if place else None
        if place is None or order is None or order.created_by != self.user or exports.expired(place.folder, order):
            raise not_found()
        try:
            return place.folder, order, RAW, exports.received(place.folder, order, RAW)
        except ExportError as e:          # Die Rohdaten sind eine Verknüpfung.
            raise not_found() from e

    def gone(self) -> ExportError:
        return not_found()


def delete(project_id: str, recording_id: str) -> None:
    """Bricht ab. War die Aufnahme gerade schon fertig, verschwindet auch sie."""
    with songs.LOCK:
        place = find(project_id, recording_id)
        if place:
            _discard(place)
        if not recordings.remove(project_id, recordings.rel_of(recording_id)) and place is None:
            raise not_found()
