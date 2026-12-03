"""Vorschau-GLB (S2a Teil 2): dieselben Vertices/Dreiecke wie im 3MF, aber unkomprimiert (reine Float-Attribute, kein
Meshopt) und mit einem Primitive je Farbe, jedes mit eigenem Material (`baseColorFactor`) statt Textur – im Browser sieht
man direkt die Druckfarben-Flächen statt der Fototextur. `write_preview_glb` gibt zusätzlich eine Statistik zurück
(dieselben Zahlen, die auch in die `<name>.colors.json` der Pipeline wandern): je Farbe Hexcode, Dreieckszahl, Fläche in
mm² und Flächenanteil in Prozent.
"""
from __future__ import annotations

import math

from ..mesh import write_glb

Vec3 = tuple[float, float, float]
Tri = tuple[int, int, int]

_COMPONENT_TYPE_FLOAT = 5126
_TARGET_ARRAY, _TARGET_ELEMENT = 34962, 34963


def _srgb_to_linear(c: float) -> float:
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _hex_to_factor(hex_color: str) -> list[float]:
    """glTF verlangt `baseColorFactor` LINEAR (Spezifikation 3.9.2) – die Hex-Farben sind sRGB, also umrechnen.

    Ohne Umrechnung wirken alle Farben im Viewer blass/ausgewaschen (gemessen 04.12.2026 an der Roboter-Probe)."""
    h = hex_color.lstrip("#")
    return [round(_srgb_to_linear(int(h[i:i + 2], 16) / 255.0), 6) for i in (0, 2, 4)] + [1.0]


def _triangle_area(v: list[Vec3], tri: Tri) -> float:
    a, b, c = v[tri[0]], v[tri[1]], v[tri[2]]
    ab = (b[0] - a[0], b[1] - a[1], b[2] - a[2])
    ac = (c[0] - a[0], c[1] - a[1], c[2] - a[2])
    cross = (ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0])
    return 0.5 * math.sqrt(cross[0] ** 2 + cross[1] ** 2 + cross[2] ** 2)


def triangle_areas(vertices: list[Vec3], triangles: list[Tri]) -> list[float]:
    """Fläche je Dreieck (gleiche Einheit wie `vertices`, hier mm → mm²)."""
    return [_triangle_area(vertices, t) for t in triangles]


def _pack_f32(values: list[float]) -> bytes:
    import struct
    return struct.pack(f"<{len(values)}f", *values)


def _pack_u32(values: list[int]) -> bytes:
    import struct
    return struct.pack(f"<{len(values)}I", *values)


def write_preview_glb(path: str, vertices: list[Vec3], triangles: list[Tri], labels: list[int],
                       colors_hex: list[str], *, area_scale: float = 1.0) -> dict:
    """Vorschau-GLB nach `path` schreiben; gibt die Statistik zurück (siehe Modul-Doku).

    `labels[i]` ist der Farbindex von `triangles[i]` (Index in `colors_hex`). Je Farbe wird genau ein Primitive mit
    eigenem Vertexsatz gebaut (Vertices nicht geteilt – jedes Primitive bekommt seine eigenen Positionen, das hält den
    Code einfach und die Datei bleibt bei den hier üblichen Dreieckszahlen klein).
    """
    areas = [a * area_scale for a in triangle_areas(vertices, triangles)]     # Statistik in mm², auch wenn Meter
    total_area = sum(areas) or 1.0
    by_color: list[list[int]] = [[] for _ in colors_hex]
    for ti, label in enumerate(labels):
        by_color[label].append(ti)

    buffer_views: list[dict] = []
    accessors: list[dict] = []
    meshes_primitives: list[dict] = []
    materials: list[dict] = []
    blob = b""
    stats: list[dict] = []

    for color_index, hex_color in enumerate(colors_hex):
        tri_indices = by_color[color_index]
        color_area = sum(areas[ti] for ti in tri_indices)
        stats.append({
            "hex": hex_color, "triangles": len(tri_indices), "area_mm2": round(color_area, 3),
            "percent": round(100.0 * color_area / total_area, 2),
        })
        if not tri_indices:
            continue
        local_vertices: list[Vec3] = []
        local_indices: list[int] = []
        for ti in tri_indices:
            for v in triangles[ti]:
                local_vertices.append(vertices[v])
                local_indices.append(len(local_vertices) - 1)
        flat_pos = [c for p in local_vertices for c in p]
        pos_bytes, idx_bytes = _pack_f32(flat_pos), _pack_u32(local_indices)

        blob += b"\x00" * (-len(blob) % 4)
        pos_view = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(pos_bytes), "target": _TARGET_ARRAY})
        blob += pos_bytes

        blob += b"\x00" * (-len(blob) % 4)
        idx_view = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": len(idx_bytes), "target": _TARGET_ELEMENT})
        blob += idx_bytes

        xs = [p[0] for p in local_vertices]
        ys = [p[1] for p in local_vertices]
        zs = [p[2] for p in local_vertices]
        pos_acc = len(accessors)
        accessors.append({
            "bufferView": pos_view, "componentType": _COMPONENT_TYPE_FLOAT, "count": len(local_vertices), "type": "VEC3",
            "min": [min(xs), min(ys), min(zs)], "max": [max(xs), max(ys), max(zs)],
        })
        idx_acc = len(accessors)
        accessors.append({"bufferView": idx_view, "componentType": 5125, "count": len(local_indices), "type": "SCALAR"})

        material_index = len(materials)
        materials.append({
            "name": hex_color, "pbrMetallicRoughness": {"baseColorFactor": _hex_to_factor(hex_color), "metallicFactor": 0.0,
                                                          "roughnessFactor": 0.8},
        })
        meshes_primitives.append({"attributes": {"POSITION": pos_acc}, "indices": idx_acc, "material": material_index,
                                   "mode": 4})

    doc = {
        "asset": {"version": "2.0", "generator": "hydrahive-printcolor"},
        "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": meshes_primitives}],
        "materials": materials, "buffers": [{"byteLength": len(blob)}],
        "bufferViews": buffer_views, "accessors": accessors,
    }
    glb = write_glb(doc, blob)
    with open(path, "wb") as handle:
        handle.write(glb)
    return {"colors": stats, "total_area_mm2": round(total_area, 3)}
