"""Austauschbare Backend-Schnittstelle (Zieldokument bild3d.md 4.5).

Ein Backend rechnet aus Bildern ein rohes GLB. Vorgesehen sind drei Wege, nur einer ist in E1a gebaut:

- ``lokal``      ComfyUI auf dem eigenen GPU-Rechner (`comfyui_backend.py`, E2a),
- ``federation`` Auftrag an einen gekoppelten Partner mit GPU (E2b),
- ``fake``       deterministisches Fake-Backend für Tests (`fake_backend.py`).

Ist kein lokales ComfyUI eingetragen, liefert `current()` `None`, und `image_to_3d` antwortet mit dem Fehler
`bild3d_no_backend`. Es gibt nie einen Rückfall auf einen Anbieter in der Cloud und keinen Netzaufruf nach außen.
Das Fake-Backend wird nur von Tests über `set_backend()` eingesetzt; eine Einstellung, die es in Betrieb aktiviert, gibt es nicht.

Der Ablauf eines Backends ist asynchron und zustandslos auf der Seite des Moduls: `submit` liefert eine Referenz (`ref`), mit
der `poll`, `fetch_result` und `cancel` den Auftrag später wiederfinden – auch nach einem Neustart des Servers.
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Literal

from .images import ImageData

State = Literal["running", "done", "failed", "unknown"]


@dataclass(frozen=True)
class JobSpec:
    """Was ein Backend für einen Auftrag bekommt. Nie ein Pfad: die Bilder sind schon gelesen und geprüft."""
    job_id: str
    image: ImageData
    views: tuple[ImageData, ...]
    prompt: str
    max_triangles: int
    height_m: float
    quality: str


@dataclass(frozen=True)
class BackendStatus:
    state: State
    progress: float = 0.0
    error_code: str = ""          # nur bei `failed`: kurzer Code des Backends (wird vom Modul bereinigt)


class Backend(ABC):
    name: str = ""

    @abstractmethod
    async def submit(self, spec: JobSpec) -> str:
        """Auftrag abgeben, Referenz zurückgeben."""

    @abstractmethod
    async def poll(self, ref: str) -> BackendStatus:
        """Stand des Auftrags. `unknown`, wenn das Backend die Referenz nicht (mehr) kennt."""

    @abstractmethod
    async def fetch_result(self, ref: str) -> bytes:
        """Rohes GLB eines fertigen Auftrags. Darf mehrfach aufgerufen werden (Wiederaufnahme nach Neustart)."""

    @abstractmethod
    async def cancel(self, ref: str) -> None:
        """Laufenden Auftrag abbrechen (best effort)."""


_ACTIVE: Backend | None = None


def current() -> Backend | None:
    """Das eingerichtete Backend oder `None` (dann gilt `bild3d_no_backend`).

    Ein per `set_backend` gesetztes Backend (nur Tests) gewinnt. Sonst das lokale ComfyUI aus der Runtime-Konfiguration
    (`comfyui_backend.configured_backend`), wenn dort eines mit lokaler Adresse eingetragen ist; sonst `None`.
    """
    if _ACTIVE is not None:
        return _ACTIVE
    from .comfyui_backend import configured_backend

    return configured_backend()


def set_backend(backend: Backend | None) -> None:
    global _ACTIVE
    _ACTIVE = backend
