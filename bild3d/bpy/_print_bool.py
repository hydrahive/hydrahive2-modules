"""Boolean-Operationen für `print_prepare.py`: Sockel (UNION) und hohl (DIFFERENCE), läuft IN Blender.

`try_hollow`: Solidify ist für Volumen falsch (baut nur eine Hülle um die Oberfläche, reißt bei komplexen Formen
leicht auf). Stattdessen: Kopie des fertigen Körpers → eigener Voxel-Remesh (saubere, gleichmäßige Topologie) →
jeder Vertex entlang seiner Normale um `hollow_mm` nach innen verschoben (`shrink_along_normals`, entspricht einem
Displace mit Richtung „Normal“) → Boolean DIFFERENCE vom Original. Das Ergebnis wird geprüft (Volumen zwischen 0
und dem Original, keine non-manifold Kanten); schlägt das fehl oder ist die Wandstärke im Verhältnis zur
kleinsten Abmessung zu groß, bleibt es ehrlich beim massiven Körper – „hohl nicht umgesetzt“ als Warnung, kein
Pfusch.
"""
from __future__ import annotations

import bmesh
import bpy

import _print_mesh as pmesh

BASE_MARGIN_MM = 2.0
BASE_OVERLAP_MM = 0.5
HOLLOW_SAFETY_FACTOR = 2.2    # hollow_mm*Faktor darf die kleinste Abmessung nicht erreichen


def _boolean_solver_name(mod) -> str:
    options = {item.identifier for item in mod.bl_rna.properties["solver"].enum_items}
    return "MANIFOLD" if "MANIFOLD" in options else "EXACT"


def boolean_op(obj, other, operation: str) -> None:
    """`obj = obj <operation> other`; `other` wird danach entfernt."""
    mod = obj.modifiers.new(name="Bool", type="BOOLEAN")
    mod.operation = operation
    mod.object = other
    mod.solver = _boolean_solver_name(mod)
    pmesh._active(obj)
    bpy.ops.object.modifier_apply(modifier=mod.name)
    bpy.data.objects.remove(other, do_unlink=True)


def add_base(obj, base_mm: float):
    """(obj, umgesetzt?). Box unter dem Modell (Grundfläche = Bounding-Box + `BASE_MARGIN_MM`), Boolean UNION."""
    if base_mm <= 0:
        return obj, False
    lo, hi = pmesh.world_bbox(obj)
    size_x = (hi.x - lo.x) + 2 * BASE_MARGIN_MM
    size_y = (hi.y - lo.y) + 2 * BASE_MARGIN_MM
    cx, cy = (lo.x + hi.x) / 2.0, (lo.y + hi.y) / 2.0
    base_top = lo.z + BASE_OVERLAP_MM
    base_bottom = lo.z - base_mm
    base_height = base_top - base_bottom
    bpy.ops.mesh.primitive_cube_add(size=1.0, location=(cx, cy, (base_top + base_bottom) / 2.0))
    base_obj = bpy.context.view_layer.objects.active
    base_obj.scale = (size_x, size_y, base_height)
    pmesh._active(base_obj)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    boolean_op(obj, base_obj, "UNION")
    return obj, True


def shrink_along_normals(obj, amount_mm: float) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.normal_update()
    for v in bm.verts:
        v.co -= v.normal * amount_mm
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()


def try_hollow(obj, hollow_mm: float, voxel_mm: float, warnings: list[str]):
    """(Objekt, umgesetzt?). Bei jedem Zweifel bleibt `obj` unverändert (siehe Moduldoku oben)."""
    if hollow_mm <= 0:
        return obj, False
    dims = obj.dimensions
    min_dim = min(dims.x, dims.y, dims.z)
    if hollow_mm * HOLLOW_SAFETY_FACTOR >= min_dim:
        warnings.append("hohl nicht umgesetzt: Wandstärke zu groß im Verhältnis zur kleinsten Abmessung")
        return obj, False

    original_volume = pmesh.mesh_volume(obj)
    work = pmesh.duplicate_object(obj)
    inner = pmesh.duplicate_object(work)
    pmesh.voxel_remesh(inner, voxel_mm)
    shrink_along_normals(inner, hollow_mm)
    if pmesh.mesh_volume(inner) <= 1e-6:
        bpy.data.objects.remove(inner, do_unlink=True)
        bpy.data.objects.remove(work, do_unlink=True)
        warnings.append("hohl nicht umgesetzt: Innenkörper nach dem Schrumpfen ungültig")
        return obj, False

    boolean_op(work, inner, "DIFFERENCE")
    new_volume = pmesh.mesh_volume(work)
    non_manifold = pmesh.count_non_manifold(work)
    if new_volume <= 1e-6 or new_volume >= original_volume - 1e-6 or non_manifold > 0:
        bpy.data.objects.remove(work, do_unlink=True)
        warnings.append("hohl nicht umgesetzt: Ergebnis nach dem Boolean nicht sicher (Volumen/Kanten ungültig)")
        return obj, False

    bpy.data.objects.remove(obj, do_unlink=True)
    return work, True
