"""Dateien über geöffnete Ordner statt über Pfade.

Wer im Projekt-Workspace schreiben darf, kann jederzeit Ordner und Dateien gegen Verknüpfungen tauschen, auch zwischen einer
Prüfung und dem Öffnen. Deshalb wird hier zuerst geöffnet, ohne Verknüpfungen zu folgen, und dann das Geöffnete geprüft."""
from __future__ import annotations

import errno
import os
import shutil
import stat
import uuid
from pathlib import Path
from typing import BinaryIO

_DIR = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
_FILE = os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK          # NONBLOCK: Eine benannte Röhre hielte sonst alles an.
_NEW = os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC
_FOREIGN = {errno.ELOOP, errno.ENOTDIR, errno.EISDIR, errno.ENXIO, errno.EACCES, errno.EPERM, errno.EEXIST}


class Untrusted(FileNotFoundError):
    """Verknüpfung, harter Link oder etwas anderes als erwartet. Zählt für Aufrufer wie „nicht da“."""


def _open(name: str, flags: int, dir_fd: int) -> int:
    try:
        return os.open(name, flags, 0o666, dir_fd=dir_fd)
    except OSError as e:
        if e.errno in _FOREIGN:
            raise Untrusted(e.errno, os.strerror(e.errno), name) from e
        raise


def same(a: Folder | BinaryIO, b: Folder | BinaryIO) -> bool:
    """Ist beides derselbe Ordner oder dieselbe Datei?"""
    return os.path.samestat(os.fstat(a.fileno()), os.fstat(b.fileno()))


class Folder:
    """Geöffneter Ordner. Er bleibt derselbe, auch wenn unter seinem Namen längst etwas anderes liegt."""

    def __init__(self, fd: int, name: str = "") -> None:
        self.fd, self.name = fd, name

    @classmethod
    def at(cls, path: Path) -> Folder:
        """Einstieg. Alles über ``path`` muss außerhalb der Reichweite von Projektmitgliedern liegen."""
        return cls(os.open(path, _DIR), path.name)

    def fileno(self) -> int:
        return self.fd

    def close(self) -> None:
        fd, self.fd = self.fd, -1
        if fd >= 0:
            os.close(fd)

    __del__ = close          # bricht ein Aufruf ab, bevor jemand den Ordner entgegennimmt

    def __enter__(self) -> Folder:
        return self

    def __exit__(self, *_) -> None:
        self.close()

    def sub(self, name: str, *deeper: str) -> Folder:
        found = Folder(_open(name, _DIR, self.fd), name)
        if not deeper:
            return found
        with found:
            return found.sub(*deeper)

    def make(self, name: str) -> Folder:
        """Unterordner, bei Bedarf neu"""
        try:
            os.mkdir(name, dir_fd=self.fd)
        except FileExistsError:
            pass
        return self.sub(name)

    def names(self) -> list[str]:
        return os.listdir(self.fd)

    def size(self, name: str) -> int | None:
        """Größe einer normalen Datei, ohne sie zu öffnen. Nur zum Schätzen, danach kann dort etwas anderes liegen."""
        try:
            info = os.stat(name, dir_fd=self.fd, follow_symlinks=False)
        except FileNotFoundError:
            return None
        return info.st_size if stat.S_ISREG(info.st_mode) else None

    def changed(self, name: str) -> float | None:
        """Wann eine normale Datei zuletzt geändert wurde (Unix-Zeit), ohne sie zu öffnen"""
        try:
            info = os.stat(name, dir_fd=self.fd, follow_symlinks=False)
        except FileNotFoundError:
            return None
        return info.st_mtime if stat.S_ISREG(info.st_mode) else None

    def file(self, name: str, *, write: bool = False, size: int | None = None, linked: bool = False) -> BinaryIO:
        """Vorhandene normale Datei, auf Wunsch nur in dieser Größe. Weitere Namen (harte Links) nur mit ``linked``: zum Lesen
        unbedenklich, denn anlegen kann sie nur, wer die Datei ohnehin lesen darf, und manche Sicherungen arbeiten damit."""
        fd = _open(name, _FILE | (os.O_RDWR if write else os.O_RDONLY), self.fd)
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or (info.st_nlink != 1 and not linked) or size not in (None, info.st_size):
            os.close(fd)
            raise Untrusted(errno.EINVAL, "keine eigene Datei", name)
        return open(fd, "r+b" if write else "rb")

    def new_file(self, name: str) -> BinaryIO:
        """Neue Datei. Liegt dort schon etwas, auch eine Verknüpfung ins Leere: ``Untrusted``."""
        return open(_open(name, _NEW | os.O_RDWR, self.fd), "w+b")

    def write(self, name: str, data: bytes) -> None:
        """Neue Datei mit diesem Inhalt"""
        with self.new_file(name) as out:
            out.write(data)

    def replace(self, name: str, data: bytes) -> None:
        """Ersetzt eine Datei in einem Schritt. Eine Verknüpfung unter diesem Namen verschwindet, ihr Ziel bleibt unberührt."""
        tmp = f"{uuid.uuid4().hex}.tmp"
        try:
            self.write(tmp, data)
            os.replace(tmp, name, src_dir_fd=self.fd, dst_dir_fd=self.fd)
        except BaseException:
            try:
                os.unlink(tmp, dir_fd=self.fd)
            except FileNotFoundError:
                pass
            raise

    def scratch(self) -> BinaryIO:
        """Zwischenablage ohne Namen. Sie verschwindet beim Schließen."""
        name = uuid.uuid4().hex
        file = self.new_file(name)
        os.unlink(name, dir_fd=self.fd)
        return file

    def remove(self, name: str) -> None:
        """Ordner samt Inhalt oder Datei. Von einer Verknüpfung verschwindet nur sie selbst, nie ihr Ziel."""
        try:
            os.unlink(name, dir_fd=self.fd)
        except (IsADirectoryError, PermissionError):
            shutil.rmtree(name, dir_fd=self.fd)


def reopen(file: BinaryIO) -> str:
    """Adresse dieser geöffneten Datei, für ein Programm, das sie mit ``pass_fds`` erbt, und für diesen Prozess.
    Anders als ihr Name lässt sie sich nicht vertauschen. Das gibt es unter Linux und macOS."""
    return f"/dev/fd/{file.fileno()}"


def replace_file(path: Path, data: bytes) -> None:
    """Ersetzt eine Datei in einem Schritt. Der Zwischenname ist nicht zu erraten und muss frei sein."""
    tmp = path.with_name(f"{uuid.uuid4().hex}.tmp")
    fd = os.open(tmp, _NEW | os.O_WRONLY, 0o666)
    try:
        with open(fd, "wb") as out:
            out.write(data)
        tmp.replace(path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise
