"""Exporte eines Songs: Ablage, Grenzen und Annahme der Stücke. Umgewandelt wird in export_convert.py.

    songs/<song_id>/exports/<export_id>/            fertig: audio.<format> und export.json
    songs/<song_id>/exports/unfinished/<export_id>/ angefangen: order.json und mix.pcm (s24le, stereo, ohne Kopf)

Ein Paket (export_package.py) liegt genauso da, nur mit package.zip statt audio.<format>, und angefangen mit 0.pcm, 1.pcm, …
und score.mid. Wie weit ein angefangener Export ist, sagt allein die Länge der Rohdaten. Alles, was Ordner anlegt, verschiebt oder
löscht, läuft unter ``songs.LOCK``: Sonst entstünde ein Song neu, der gerade in den Papierkorb geht. Vor Projektmitgliedern,
die im Workspace Dateien vertauschen, schützt die Sperre nicht: Dafür wird nur über geöffnete Ordner gearbeitet (nofollow.py).
"""
from __future__ import annotations

import os
import shutil
import time
from typing import BinaryIO

from . import songs, storage
from .export_orders import FRAME_BYTES, Entry, Order, Package, Settings, clean, safe_name  # noqa: F401 - gehören für Aufrufer hierher
from .export_places import UNFINISHED, base, find, read, walk
from .nofollow import Folder, Untrusted

PART_BYTES = 16 * 1024 * 1024          # passt durch jeden nginx des Kerns und hält den Speicher klein
MAX_MINUTES = 60
MAX_OPEN = 2                           # je Nutzer und Projekt
EXPIRES_S = 2 * 60 * 60                # ohne neues Stück …
LONGEST_S = 24 * 60 * 60               # … und insgesamt
MAX_STORED = 100                       # fertige Exporte je Projekt …
MAX_STORED_BYTES = 10 * 1000 ** 3      # … und ihre Größe zusammen. Eine Stunde WAV in 24 Bit braucht 1 GB.
MAX_PACKAGE_BYTES = 6 * 1000 ** 3
KEEP_FREE_BYTES = 2 * 1000 ** 3        # so viel bleibt auf der Platte frei
_MAX_ORDER = 1024 * 1024               # order.json eines Pakets mit Liedtext und 65 Dateien


class ExportError(RuntimeError):
    """``code`` und ``params`` gehen an den Browser, der Text ist für den Nutzer."""
    def __init__(self, status: int, code: str, message: str, **params) -> None:
        super().__init__(message)
        self.status, self.code, self.params = status, code, params


def not_found() -> ExportError:
    return ExportError(404, "export_not_found", "Diesen Export gibt es nicht oder nicht mehr.")


busy: set[str] = set()          # wird gerade umgewandelt und verfällt so lange nicht


def audio_name(entry: Settings) -> str:
    return "package.zip" if entry.format == "zip" else f"audio.{entry.format}"


def _limit(order: Order) -> ExportError | None:
    """Was an dieser Bestellung zu groß ist"""
    if order.seconds > MAX_MINUTES * 60:
        return ExportError(422, "export_too_long", f"Ein Export darf höchstens {MAX_MINUTES} Minuten lang sein.")
    if isinstance(order, Package) and order.out_bytes > MAX_PACKAGE_BYTES:
        return ExportError(422, "package_too_large", f"Das Paket kann bis zu {size_text(order.out_bytes)} groß werden, erlaubt sind "
                           f"{size_text(MAX_PACKAGE_BYTES)}. Bitte nimm weniger Spuren oder 16 Bit.")
    return None


def _read_order[T: Order](folder: Folder, kind: type[T]) -> T | None:
    """Wer sie im Workspace vergrößert, kommt damit nicht weiter: Die Grenzen gelten auch hier."""
    order = read(folder, "order.json", kind, _MAX_ORDER)
    return order if order and _limit(order) is None else None


def read_order(folder: Folder) -> Order | None:
    return _read_order(folder, Order) or _read_order(folder, Package)


def _open(song_id: str, folder: Folder) -> tuple[BinaryIO, Entry] | None:
    """Klang und Eintrag eines fertigen Exports"""
    entry = read(folder, "export.json", Entry)
    if entry is None or entry.export_id != folder.name:
        return None
    try:
        file = folder.file(audio_name(entry))
    except FileNotFoundError:
        return None
    # Der Ordner sagt, wohin der Export gehört, und die Platte, wie groß er ist.
    return file, entry.model_copy(update={"song_id": song_id, "bytes": os.fstat(file.fileno()).st_size})


def listing(project_id: str) -> list[Entry]:
    """Fertige Exporte, neueste zuerst"""
    found = []
    with songs.LOCK:
        _drop_expired(project_id)
        for place in walk(project_id, unfinished=False):
            if done := _open(place.song_id, place.folder):
                done[0].close()
                found.append(done[1])
    return sorted(found, key=lambda e: (e.created_at, e.export_id), reverse=True)


def finished(project_id: str, export_id: str) -> tuple[BinaryIO, Entry] | None:
    """Fertiger Export. Die Datei ist geprüft und offen, wer sie bekommt, schließt sie."""
    with songs.LOCK:
        place = find(project_id, export_id, unfinished=False)
        return _open(place.song_id, place.folder) if place else None


def expired(folder: Folder, order: Order | None) -> bool:
    """Seit zwei Stunden kein neues Stück und nicht in Arbeit"""
    if folder.name in busy:
        return False
    now = time.time()
    if order is None:
        return now - os.fstat(folder.fileno()).st_mtime > EXPIRES_S
    # Ein großes Paket braucht über eine langsame Leitung Stunden. Solange Stücke kommen, bleibt es.
    latest = max([order.started, *(t for name in order.raw_names if (t := folder.changed(name)))])
    return now - order.started > LONGEST_S or now - latest > EXPIRES_S


def _drop_expired(project_id: str) -> None:
    """Auch im Papierkorb: Dort käme sonst niemand mehr an angefangene Exporte heran."""
    for trash in (False, True):
        for place in walk(project_id, unfinished=True, trash=trash):
            if expired(place.folder, read_order(place.folder)):
                try:
                    place.parent.remove(place.folder.name)
                except OSError:
                    pass          # beim nächsten Mal wieder


def size_text(n: int) -> str:
    value, unit = (n / 1000 ** 3, "GB") if n >= 1000 ** 3 else (n / 1000 ** 2, "MB")
    return f"{value:.1f} {unit}".replace(".", ",")


def _check_stored(project_id: str, order: Order, running: list[Order]) -> None:
    stored = listing(project_id)
    count = len(stored) + len(running) + 1 - MAX_STORED
    size = sum(e.bytes for e in stored) + sum(o.out_bytes for o in running) + order.out_bytes - MAX_STORED_BYTES
    if count <= 0 and size <= 0:
        return
    oldest: list[Entry] = []
    for e in reversed(stored):
        if count <= 0 and size <= 0:
            break
        oldest.append(e)
        count, size = count - 1, size - e.bytes
    names = ", ".join(f"„{e.name}“ ({e.format.upper()}, {size_text(e.bytes)})" for e in oldest[:5])
    more = f" und {len(oldest) - 5} weitere" if len(oldest) > 5 else ""
    raise ExportError(409, "exports_full", f"Dieses Projekt hat keinen Platz für einen weiteren Export (höchstens {MAX_STORED} Dateien und "
                      f"{size_text(MAX_STORED_BYTES)}). Bitte zuerst ältere löschen: {names}{more}.", export_ids=[e.export_id for e in oldest])


def _written(folder: Folder, order: Order) -> int:
    """Was davon schon auf der Platte liegt"""
    size = sum(folder.size(name) or 0 for name in order.raw_names)
    if isinstance(order, Package):
        try:
            with folder.sub("ready") as ready:
                size += ready.size(audio_name(order)) or 0
        except FileNotFoundError:
            pass
    return size


def begin(project_id: str, order: Order) -> str:
    if too_big := _limit(order):
        raise too_big
    with songs.LOCK:
        try:
            song = base(project_id).sub(order.song_id) if storage.is_valid_id(order.song_id) else None
        except FileNotFoundError:
            song = None
        if song is None or song.size("song.json") is None:
            raise ExportError(404, "song_not_found", "Diesen Song gibt es nicht mehr.")
        _drop_expired(project_id)
        running = [(p.folder, o) for p in walk(project_id, unfinished=True) if (o := read_order(p.folder))]
        own = [d.name for d, o in running if o.created_by == order.created_by]
        if len(own) >= MAX_OPEN:
            raise ExportError(409, "exports_open", f"Es laufen schon {len(own)} Exporte von dir. Bitte warte, bis einer fertig ist, oder brich "
                              "einen ab. Liegen gebliebene verfallen nach 2 Stunden.", export_ids=own)
        _check_stored(project_id, order, [o for _, o in running])
        # Was laufende Exporte noch schreiben werden, ist schon vergeben.
        promised = sum(max(0, o.peak_bytes - _written(d, o)) for d, o in running)
        if shutil.disk_usage(song.fileno()).free < promised + order.peak_bytes + KEEP_FREE_BYTES:
            raise ExportError(507, "disk_full", f"Auf dem Server ist zu wenig Platz frei. Dieser Export braucht {size_text(order.peak_bytes)}.")
        export_id = storage.new_id()
        try:
            with song.make("exports").make(UNFINISHED).make(export_id) as folder:
                folder.write("order.json", order.model_dump_json().encode())
        except Untrusted as e:
            raise ExportError(409, "export_failed", "Der Ordner für Exporte ist eine Verknüpfung.") from e
    return export_id


def received(folder: Folder, order: Order, name: str = "mix.pcm") -> int:
    """Bytes in ganzen Stücken. Ein halbes am Ende stammt von einem Absturz und wird überschrieben."""
    try:
        with folder.file(name) as f:
            size = os.fstat(f.fileno()).st_size
    except Untrusted as e:
        raise not_found() from e
    except FileNotFoundError:
        size = 0
    return size if size == order.file_bytes else min(size, order.file_bytes) // PART_BYTES * PART_BYTES


def opened[T: Order](project_id: str, export_id: str, user: str, kind: type[T] = Order) -> tuple[Folder, T]:
    """Angefangener Export dieser Art. Weiterführen kann ihn nur, wer ihn begonnen hat."""
    place = find(project_id, export_id, unfinished=True)
    order = _read_order(place.folder, kind) if place else None
    if place is None or order is None or order.created_by != user or expired(place.folder, order):
        raise not_found()
    return place.folder, order


def delete(project_id: str, export_id: str) -> None:
    with songs.LOCK:
        places = [p for unfinished in (False, True) if (p := find(project_id, export_id, unfinished=unfinished))]
        if not places:
            raise not_found()
        for place in places:
            place.parent.remove(export_id)
