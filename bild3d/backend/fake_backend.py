"""Fake-Backend für Tests: kein Netz, keine GPU, deterministisch. Wird nie in Betrieb aktiviert (siehe `backends.py`).

Steuerbar: wie viele `poll`-Aufrufe ein Auftrag braucht, ob er scheitert, ob er nie fertig wird, ob ein Aufruf hängt.
Alle Aufrufe werden mitgezählt, damit Tests sehen, was das Modul wann getan hat.
"""
from __future__ import annotations

import asyncio
import json
import struct

from .backends import Backend, BackendStatus, JobSpec


def tiny_glb() -> bytes:
    """Ein gültiges GLB mit einem einzigen Dreieck (nur POSITION)."""
    positions = struct.pack("<9f", 0, 0, 0, 1, 0, 0, 0, 1, 0)
    doc = {
        "asset": {"version": "2.0", "generator": "bild3d-fake"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}}]}],
        "buffers": [{"byteLength": len(positions)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(positions)}],
        "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3",
                       "min": [0, 0, 0], "max": [1, 1, 0]}],
    }
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(positions), 0x004E4942) + positions
    return struct.pack("<III", 0x46546C67, 2, 12 + len(body)) + body


class FakeBackend(Backend):
    name = "fake"

    def __init__(self, *, steps: int = 2, fail_code: str = "", never_finish: bool = False, glb: bytes | None = None) -> None:
        self.steps = steps
        self.fail_code = fail_code
        self.never_finish = never_finish
        self.glb = glb if glb is not None else tiny_glb()
        self.hang_poll = False
        self.hang_submit = False
        self.raise_on_poll: Exception | None = None
        self.forget_all = False             # simuliert ein Backend, das seine Aufträge verloren hat
        self.jobs: dict[str, dict] = {}
        self.submitted: list[JobSpec] = []
        self.polls = 0
        self.cancelled: list[str] = []

    async def submit(self, spec: JobSpec) -> str:
        if self.hang_submit:
            await asyncio.sleep(3600)
        ref = f"fake-{len(self.submitted) + 1}"
        self.submitted.append(spec)
        self.jobs[ref] = {"polls": 0, "cancelled": False}
        return ref

    async def poll(self, ref: str):
        self.polls += 1
        if self.hang_poll:
            await asyncio.sleep(3600)
        if self.raise_on_poll is not None:
            raise self.raise_on_poll
        job = self.jobs.get(ref)
        if job is None or self.forget_all:
            return BackendStatus("unknown")
        if job["cancelled"]:
            return BackendStatus("failed", error_code="cancelled")
        job["polls"] += 1
        if self.fail_code and job["polls"] >= self.steps:
            return BackendStatus("failed", error_code=self.fail_code)
        if self.never_finish or job["polls"] < self.steps:
            return BackendStatus("running", progress=min(0.9, job["polls"] / max(1, self.steps)))
        return BackendStatus("done", progress=1.0)

    async def fetch_result(self, ref: str) -> bytes:
        if ref not in self.jobs:
            raise KeyError(ref)
        return self.glb

    async def cancel(self, ref: str) -> None:
        self.cancelled.append(ref)
        if ref in self.jobs:
            self.jobs[ref]["cancelled"] = True
