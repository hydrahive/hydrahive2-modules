"""Bericht und Export für `print_prepare.py` (läuft IN Blender, nur `bpy`/`bmesh` + Python-Standardbibliothek).

`build_report`: bmesh-Prüfung (non-manifold, Volumen, Maße, Dreiecke, H3C-Bett). `export_stl`: über den
eingebauten STL-Exporter. `export_3mf`: Blender 4.5 hat keinen eingebauten 3MF-Export – das Paket wird hier von
Hand als ZIP geschrieben (`[Content_Types].xml`, `_rels/.rels`, `3D/3dmodel.model`, Einheit Millimeter).
"""
from __future__ import annotations

import json
import zipfile
from pathlib import Path

import bmesh
import bpy

H3C_BED_MM = (330.0, 320.0, 325.0)


def build_report(obj, args, base_done: bool, hollow_done: bool, warnings: list[str],
                 figure_height_mm: float) -> dict:
    """`figure_height_mm`: Höhe der Figur allein, vor einem eventuellen Sockel (S1-Befund Fall C – ein Sockel
    kommt ZUSÄTZLICH zur Figur dazu; `size_mm[2]` ist danach die Gesamthöhe inkl. Sockel, ehrlich getrennt)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.transform(obj.matrix_world)
    non_manifold = sum(1 for e in bm.edges if not e.is_manifold)
    volume_mm3 = bm.calc_volume(signed=False)
    triangles = sum(1 for f in bm.faces if len(f.verts) == 3)
    bm.free()

    dims = obj.dimensions
    size_mm = [round(dims.x, 3), round(dims.y, 3), round(dims.z, 3)]
    fits = size_mm[0] <= H3C_BED_MM[0] and size_mm[1] <= H3C_BED_MM[1] and size_mm[2] <= H3C_BED_MM[2]
    if not fits:
        warnings.append("Modell passt nicht auf das H3C-Druckbett (330×320×325 mm)")
    if args.base_mm > 0 and not base_done:
        warnings.append("Sockel angefordert, aber nicht umgesetzt")

    return {
        "watertight": non_manifold == 0,
        "non_manifold_edges": non_manifold,
        "volume_cm3": round(volume_mm3 / 1000.0, 3),
        "size_mm": size_mm,
        "figure_height_mm": round(figure_height_mm, 3),
        "triangles": triangles,
        "fits_h3c": fits,
        "base_mm": args.base_mm,
        "base_done": base_done,
        "hollow_mm": args.hollow_mm,
        "hollow_done": hollow_done,
        "warnings": warnings,
    }


def export_stl(obj, path: Path) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.wm.stl_export(filepath=str(path), export_selected_objects=True, apply_modifiers=True, global_scale=1.0)


def export_3mf(obj, path: Path) -> None:
    mesh = obj.data
    mat = obj.matrix_world
    verts = [mat @ v.co for v in mesh.vertices]
    tris = []
    for poly in mesh.polygons:
        if len(poly.vertices) != 3:
            raise RuntimeError("3MF-Export erwartet ein trianguliertes Mesh")
        tris.append(tuple(poly.vertices))

    vtx_xml = "".join(f'<vertex x="{v.x:.6f}" y="{v.y:.6f}" z="{v.z:.6f}"/>' for v in verts)
    tri_xml = "".join(f'<triangle v1="{a}" v2="{b}" v3="{c}"/>' for a, b, c in tris)
    model_xml = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<model unit="millimeter" xml:lang="en-US" '
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
        f'<resources><object id="1" type="model"><mesh>'
        f'<vertices>{vtx_xml}</vertices><triangles>{tri_xml}</triangles>'
        '</mesh></object></resources><build><item objectid="1"/></build></model>'
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>'
        '</Types>'
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Target="/3D/3dmodel.model" Id="rel0" '
        'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>'
        '</Relationships>'
    )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("3D/3dmodel.model", model_xml)


def write_report(report: dict, path: Path) -> None:
    path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
