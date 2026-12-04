"""Druckfarben auf ein geschlossenes Netz übertragen (S1 + S2a zusammen).

Befund 04.12.2026 (gemessen): Die farbige Hunyuan-Ausgabe ist **nicht geschlossen** – an der Testfigur hängen ~5 000
Kanten an drei oder mehr Flächen, 55 sind offen (schon das Roh-Netz hat 11 405 solche Kanten). Bambu Studio meldet das
als „open edges“. Das S1-Ergebnis (`print_prepare`, Voxel-Neuaufbau in Blender) ist geschlossen (0 offene Kanten), hat
aber keine Farbe mehr. Darum: Farbe je Dreieck aus dem texturierten Modell bestimmen (wie bisher) und dann jedem Dreieck
des geschlossenen Netzes die Farbe des **nächstgelegenen** Dreiecks geben (Schwerpunkt zu Schwerpunkt, Raster-Suche).

Lage: Beide Netze sind in 3MF-Konvention (Z oben, mm). S1 zentriert X/Y und legt Z=0; mit Sockel steht die Figur um
`base_mm` höher. Deshalb wird die Quelle so verschoben, dass X/Y-Mitte und **Oberkante** übereinstimmen.
"""
from __future__ import annotations

import math
import struct
from pathlib import Path

from ..errors import Bild3dError

Vec3 = tuple[float, float, float]
Tri = tuple[int, int, int]

MAX_STL_BYTES = 200 * 1024 * 1024
MAX_STL_TRIANGLES = 2_000_000


def _err(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


def read_binary_stl(path: Path) -> tuple[list[Vec3], list[Tri]]:
    """Binäre STL lesen (Blender exportiert binär). Ecken je Dreieck neu (Schweißen macht `threemf.weld`)."""
    data = Path(path).read_bytes()
    if len(data) > MAX_STL_BYTES or len(data) < 84:
        raise _err("STL zu groß oder zu klein")
    n = struct.unpack_from("<I", data, 80)[0]
    if n > MAX_STL_TRIANGLES or len(data) != 84 + 50 * n:
        raise _err("keine gültige binäre STL (ASCII-STL wird nicht gelesen)")
    verts: list[Vec3] = []
    tris: list[Tri] = []
    for i in range(n):
        f = struct.unpack_from("<12f", data, 84 + 50 * i)
        base = len(verts)
        verts += [(f[3], f[4], f[5]), (f[6], f[7], f[8]), (f[9], f[10], f[11])]
        tris.append((base, base + 1, base + 2))
    return verts, tris


def _centroids(v: list[Vec3], t: list[Tri]) -> list[Vec3]:
    return [((v[a][0] + v[b][0] + v[c][0]) / 3.0, (v[a][1] + v[b][1] + v[c][1]) / 3.0,
             (v[a][2] + v[b][2] + v[c][2]) / 3.0) for a, b, c in t]


def _bounds(points: list[Vec3]) -> tuple[Vec3, Vec3]:
    return (tuple(min(p[i] for p in points) for i in range(3)),     # type: ignore[return-value]
            tuple(max(p[i] for p in points) for i in range(3)))


def align_source(src: list[Vec3], dst: list[Vec3]) -> list[Vec3]:
    """Quelle verschieben: X/Y-Mitte gleich, Oberkante gleich (Sockel unten bleibt so außen vor)."""
    (slo, shi), (dlo, dhi) = _bounds(src), _bounds(dst)
    dx = (dlo[0] + dhi[0]) / 2.0 - (slo[0] + shi[0]) / 2.0
    dy = (dlo[1] + dhi[1]) / 2.0 - (slo[1] + shi[1]) / 2.0
    dz = dhi[2] - shi[2]
    return [(x + dx, y + dy, z + dz) for x, y, z in src]


def transfer_labels(src_v: list[Vec3], src_t: list[Tri], src_labels: list[int],
                    dst_v: list[Vec3], dst_t: list[Tri]) -> list[int]:
    """Jedem Ziel-Dreieck die Farbe des nächstgelegenen Quell-Dreiecks (Schwerpunkte) geben."""
    if not src_t or len(src_labels) != len(src_t):
        raise _err("Farbübertragung: Quelle leer oder Farben passen nicht")
    sc = _centroids(src_v, src_t)
    dc = _centroids(dst_v, dst_t)
    lo, hi = _bounds(sc)
    extent = max(hi[i] - lo[i] for i in range(3)) or 1.0
    cell = extent / max(8.0, round(len(sc) ** (1 / 3)))           # ~1 Schwerpunkt je Zelle
    grid: dict[tuple[int, int, int], list[int]] = {}
    for i, (x, y, z) in enumerate(sc):
        grid.setdefault((int(math.floor(x / cell)), int(math.floor(y / cell)), int(math.floor(z / cell))), []).append(i)
    out: list[int] = []
    for x, y, z in dc:
        cx, cy, cz = int(math.floor(x / cell)), int(math.floor(y / cell)), int(math.floor(z / cell))
        best, best_d, r = -1, float("inf"), 0
        while True:
            for gx in range(cx - r, cx + r + 1):
                for gy in range(cy - r, cy + r + 1):
                    for gz in range(cz - r, cz + r + 1):
                        if r and max(abs(gx - cx), abs(gy - cy), abs(gz - cz)) != r:
                            continue                                  # nur die neue Schale prüfen
                        for i in grid.get((gx, gy, gz), ()):
                            px, py, pz = sc[i]
                            d = (px - x) ** 2 + (py - y) ** 2 + (pz - z) ** 2
                            if d < best_d:
                                best, best_d = i, d
            # Fertig, sobald der Treffer sicher näher ist als alles außerhalb der geprüften Schalen.
            if best >= 0 and best_d <= (r * cell) ** 2:
                break
            r += 1
            if r > 64:
                break
        out.append(src_labels[best] if best >= 0 else 0)
    return out
