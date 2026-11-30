"""Fake-Backend für Tests: kein Netz, keine GPU, deterministisch. Wird nie in Betrieb aktiviert (siehe `backends.py`).

Steuerbar: wie viele `poll`-Aufrufe ein Auftrag braucht, ob er scheitert, ob er nie fertig wird, ob ein Aufruf hängt.
Alle Aufrufe werden mitgezählt, damit Tests sehen, was das Modul wann getan hat.
"""
from __future__ import annotations

import asyncio
import json
import math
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


def sphere_glb(rings: int = 40, segments: int = 60, *, radii=(0.5, 1.5, 0.5), offset=(3.0, 7.0, -2.0)) -> bytes:
    """Ellipsoid mit Indizes und nur `POSITION` (wie die Rohausgabe des echten Modells), Mitte bei `offset`: weit weg vom
    Boden und vom Ursprung, mit vielen Dreiecken (`2 * rings * segments`) – damit die Nachbearbeitung etwas zu tun hat."""
    pos: list[float] = []
    for r in range(rings + 1):
        phi = math.pi * r / rings
        for s in range(segments + 1):
            theta = 2 * math.pi * s / segments
            pos += [offset[0] + radii[0] * math.sin(phi) * math.cos(theta), offset[1] + radii[1] * math.cos(phi),
                    offset[2] + radii[2] * math.sin(phi) * math.sin(theta)]
    idx: list[int] = []
    for r in range(rings):
        for s in range(segments):
            a, b = r * (segments + 1) + s, (r + 1) * (segments + 1) + s
            idx += [a, b, a + 1, a + 1, b, b + 1]
    pos_bytes = struct.pack(f"<{len(pos)}f", *pos)
    idx_bytes = struct.pack(f"<{len(idx)}I", *idx)
    doc = {
        "asset": {"version": "2.0", "generator": "bild3d-fake"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1, "mode": 4}]}],
        "buffers": [{"byteLength": len(pos_bytes) + len(idx_bytes)}],
        "bufferViews": [{"buffer": 0, "byteOffset": 0, "byteLength": len(pos_bytes), "target": 34962},
                        {"buffer": 0, "byteOffset": len(pos_bytes), "byteLength": len(idx_bytes), "target": 34963}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": len(pos) // 3, "type": "VEC3",
             "min": [min(pos[i::3]) for i in range(3)], "max": [max(pos[i::3]) for i in range(3)]},
            {"bufferView": 1, "componentType": 5125, "count": len(idx), "type": "SCALAR"},
        ],
    }
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    body = (struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(pos_bytes) + len(idx_bytes), 0x004E4942)
            + pos_bytes + idx_bytes)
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
