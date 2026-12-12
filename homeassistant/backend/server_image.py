"""HAOS-Image beschaffen: feste offizielle Quelle, SHA-256-Pruefung, Entpacken.

Die Version ist bewusst gepinnt (kein "latest"): so ist bekannt, was installiert
wird, und die Pruefsumme laesst sich vorab festlegen. Ein neues HAOS wird per
Modul-Update ausgeliefert, nicht beim Kunden zur Laufzeit geraten.
"""
from __future__ import annotations

import asyncio
import hashlib
import lzma
import shutil
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlsplit

import httpx

_ALLOWED_HOST = "github.com"
_ALLOWED_PREFIX = "/home-assistant/operating-system/releases/download/"
_CHUNK = 1024 * 1024


class ImageError(RuntimeError):
    def __init__(self, code: str, **params):
        super().__init__(f"{code}: {params}")
        self.code = code
        self.params = params


@dataclass(frozen=True)
class Release:
    version: str
    url: str
    sha256: str   # des .xz-Archivs
    size: int     # Bytes des .xz-Archivs (fuer die Fortschrittsanzeige)


PINNED = Release(
    version="18.4",
    url=("https://github.com/home-assistant/operating-system/releases/download/18.4/"
         "haos_ova-18.4.qcow2.xz"),
    sha256="756ec485b1b153099ca53e88a5eebd63a801d56b791afe5c6d63ef94a35dc02d",
    size=508539728,
)


def url_allowed(url: str) -> bool:
    p = urlsplit(url)
    return p.scheme == "https" and p.hostname == _ALLOWED_HOST and p.path.startswith(_ALLOWED_PREFIX)


def image_path(cache_dir: Path) -> Path:
    return cache_dir / f"haos_ova-{PINNED.version}.qcow2"


def _cleanup(*paths: Path) -> None:
    for p in paths:
        p.unlink(missing_ok=True)


def _unpack(src: Path, dst: Path, on_progress: Callable[[int], None] | None) -> None:
    # Entpackte Groesse ist vorab nicht bekannt; Fortschritt grob ueber gelesene Archiv-Bytes.
    with src.open("rb") as raw, lzma.open(raw, "rb") as fin, dst.open("wb") as fout:
        total = src.stat().st_size or 1
        while chunk := fin.read(_CHUNK):
            fout.write(chunk)
            if on_progress:
                on_progress(80 + min(19, int(19 * raw.tell() / total)))


async def fetch_image(
    cache_dir: Path,
    *,
    transport: httpx.AsyncBaseTransport | None = None,
    on_progress: Callable[[int], None] | None = None,
) -> Path:
    """Liefert den Pfad der entpackten qcow2 (aus dem Cache oder frisch geladen)."""
    rel = PINNED
    if not url_allowed(rel.url):
        raise ImageError("ha_image_url_not_allowed")
    cache_dir.mkdir(parents=True, exist_ok=True)
    target = image_path(cache_dir)
    if target.exists():
        if on_progress:
            on_progress(100)
        return target

    part = cache_dir / (target.name + ".xz.part")
    qpart = cache_dir / (target.name + ".part")
    try:
        sha = hashlib.sha256()
        got = 0
        async with httpx.AsyncClient(transport=transport, follow_redirects=True,
                                     timeout=httpx.Timeout(30.0, read=120.0)) as http:
            async with http.stream("GET", rel.url) as resp:
                if resp.status_code != 200:
                    raise ImageError("ha_image_download_failed", status=resp.status_code)
                f = part.open("wb")
                try:
                    async for chunk in resp.aiter_bytes(_CHUNK):
                        f.write(chunk)
                        sha.update(chunk)
                        got += len(chunk)
                        if on_progress and rel.size:
                            on_progress(min(79, int(80 * got / rel.size)))
                finally:
                    f.close()
        if sha.hexdigest() != rel.sha256:
            raise ImageError("ha_image_hash_mismatch")
        try:
            await asyncio.to_thread(_unpack, part, qpart, on_progress)
        except (lzma.LZMAError, EOFError, OSError) as exc:
            raise ImageError("ha_image_unpack_failed", reason=str(exc)[:120]) from exc
        qpart.replace(target)
        if on_progress:
            on_progress(100)
        return target
    except httpx.HTTPError as exc:
        raise ImageError("ha_image_download_failed", reason=str(exc)[:120]) from exc
    finally:
        _cleanup(part, qpart)


def free_cache(cache_dir: Path) -> None:
    """Gecachtes Image loeschen (nach erfolgreichem Setup, spart ~1 GB)."""
    if cache_dir.is_dir():
        shutil.rmtree(cache_dir, ignore_errors=True)
