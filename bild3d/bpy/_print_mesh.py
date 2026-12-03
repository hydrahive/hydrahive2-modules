"""Grund-Mesh-Operationen für `print_prepare.py` (läuft IN Blender, nur `bpy`/`bmesh`/`mathutils`).

Import, Zusammenführen, Skalieren auf Zielhöhe, Voxel-Remesh, Zentrieren/Absetzen, Triangulieren, Grund-Prüfungen
(bmesh: non-manifold, Volumen, Bounding-Box). Boolean-Operationen (Sockel, hohl) stehen in `_print_bool.py`.
"""
from __future__ import annotations

import bmesh
import bpy
import mathutils


def _active(obj) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def clear_scene() -> None:
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    for mesh in list(bpy.data.meshes):
        if mesh.users == 0:
            bpy.data.meshes.remove(mesh)


def set_units_mm(scene) -> None:
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 0.001
    scene.unit_settings.length_unit = "MILLIMETERS"


def import_glb(path: str) -> list:
    bpy.ops.import_scene.gltf(filepath=path)
    meshes = [o for o in bpy.context.selected_objects if o.type == "MESH"]
    if not meshes:
        meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError("Keine Mesh-Objekte im GLB gefunden")
    return meshes


def join_meshes(meshes: list):
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    obj = bpy.context.view_layer.objects.active
    _active(obj)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def check_up_axis(obj, warnings: list[str]) -> None:
    """Keine eigene Y→Z-Drehung (Blenders Importer macht das schon) – nur Plausibilität nach dem Import prüfen."""
    d = obj.dimensions
    if d.z <= 1e-9:
        raise RuntimeError("Mesh hat keine Ausdehnung in Z – unerwartete Achsenlage nach dem Import")
    if d.z < 0.15 * max(d.x, d.y, 1e-9):
        warnings.append("Modell wirkt nach dem Import eher liegend (Z klein gegen X/Y) – Achsenlage prüfen")


def scale_to_height(obj, height_mm: float) -> None:
    current = obj.dimensions.z
    if current <= 1e-9:
        raise RuntimeError("Modell hat keine Höhe")
    factor = height_mm / current
    obj.scale = tuple(s * factor for s in obj.scale)
    _active(obj)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)


def voxel_remesh(obj, voxel_mm: float) -> None:
    mod = obj.modifiers.new(name="VoxelRemesh", type="REMESH")
    mod.mode = "VOXEL"
    mod.voxel_size = voxel_mm
    mod.use_remove_disconnected = False
    _active(obj)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def duplicate_object(obj):
    _active(obj)
    bpy.ops.object.duplicate()
    return bpy.context.view_layer.objects.active


def world_bbox(obj) -> tuple[mathutils.Vector, mathutils.Vector]:
    corners = [obj.matrix_world @ mathutils.Vector(c) for c in obj.bound_box]
    lo = mathutils.Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
    hi = mathutils.Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
    return lo, hi


def mesh_volume(obj) -> float:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bm.transform(obj.matrix_world)
    vol = bm.calc_volume(signed=False)
    bm.free()
    return vol


def count_non_manifold(obj) -> int:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    count = sum(1 for e in bm.edges if not e.is_manifold)
    bm.free()
    return count


def center_and_drop(obj) -> None:
    lo, hi = world_bbox(obj)
    cx, cy = (lo.x + hi.x) / 2.0, (lo.y + hi.y) / 2.0
    obj.location.x -= cx
    obj.location.y -= cy
    obj.location.z -= lo.z
    _active(obj)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)


def triangulate(obj) -> None:
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.triangulate(bm, faces=bm.faces, quad_method="BEAUTY", ngon_method="BEAUTY")
    bm.to_mesh(obj.data)
    bm.free()
    obj.data.update()
