"""GLB entpacken (unkomprimiert, via `gltfpack -noq`) und als einfaches Mesh lesen (S2a).

`unpack` ruft dasselbe mitgelieferte `gltfpack` auf wie `backend.mesh` (gleiche Prüfsummen, gleiches
`node --permission`-Muster), aber mit `-noq` (keine Quantisierung) und *ohne* `-cc` (keine Meshopt-Kompression):
Ergebnis ist ein GLB mit reinen Float-Attributen, das sich ohne Dekoder lesen lässt. `read_mesh` liest daraus
Positionen (Welt-Koordinaten, Knoten-Transform angewandt), Dreiecke, UV (`TEXCOORD_0`) und das Bild der
`baseColorTexture` (PIL). Mehrere Primitive/Meshes der Szene werden zu einem Mesh zusammengefügt.
"""
from __future__ import annotations

import shutil
import struct
import subprocess
from dataclasses import dataclass
from pathlib import Path

from ..errors import Bild3dError
from ..mesh import GLTFPACK_DIR, _apply, _compose, _mul, find_node, read_glb, verify_gltfpack

_COMPONENTS = {5120: ("b", 1, 127.0), 5121: ("B", 1, 255.0), 5122: ("h", 2, 32767.0),
               5123: ("H", 2, 65535.0), 5125: ("I", 4, None), 5126: ("f", 4, None)}
_WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def _err(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


@dataclass
class Mesh:
    positions: list[tuple[float, float, float]]
    triangles: list[tuple[int, int, int]]
    uv: list[tuple[float, float]]
    image: object | None     # PIL.Image.Image | None


def unpack(glb_path: str | Path, workdir: str | Path, *, timeout_s: float = 60.0) -> Path:
    """GLB in `workdir` mit `gltfpack -noq` (ohne `-cc`) entpacken; gibt den Pfad des Ergebnisses zurück."""
    node = find_node()
    if not node:
        raise Bild3dError("bild3d_node_missing")
    verify_gltfpack()
    work = Path(workdir).resolve()
    work.mkdir(parents=True, exist_ok=True)
    in_path = work / "in.glb"
    out_path = work / "out.glb"
    src = Path(glb_path).resolve()
    if src != in_path:
        shutil.copyfile(src, in_path)
    out_path.unlink(missing_ok=True)
    cmd = [node, "--permission", f"--allow-fs-read={GLTFPACK_DIR}", f"--allow-fs-read={work}",
           f"--allow-fs-write={work}", str(GLTFPACK_DIR / "cli.js"), "-i", str(in_path), "-o", str(out_path), "-noq"]
    env = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": str(work)}
    try:
        proc = subprocess.run(cmd, cwd=work, env=env, capture_output=True, timeout=timeout_s)
    except FileNotFoundError:
        raise Bild3dError("bild3d_node_missing") from None
    except subprocess.TimeoutExpired:
        raise Bild3dError("bild3d_timeout", "gltfpack (printcolor)") from None
    if proc.returncode != 0 or not out_path.is_file():
        tail = proc.stderr.decode("utf-8", "replace").strip().replace(str(work), "<arbeit>")[-200:]
        raise _err(f"gltfpack ist fehlgeschlagen: {tail}")
    return out_path


def _read_accessor(doc: dict, binary: bytes, acc_index: int) -> list[tuple[float, ...]]:
    acc = doc["accessors"][acc_index]
    comp_type, type_ = acc.get("componentType"), acc.get("type")
    if comp_type not in _COMPONENTS or type_ not in _WIDTH:
        raise _err("Accessor-Typ wird nicht unterstützt")
    fmt, size, div = _COMPONENTS[comp_type]
    ncomp, count = _WIDTH[type_], acc.get("count")
    view = doc["bufferViews"][acc["bufferView"]]
    stride = view.get("byteStride") or ncomp * size
    start = int(view.get("byteOffset", 0)) + int(acc.get("byteOffset", 0))
    out = []
    for i in range(count):
        off = start + i * stride
        vals = struct.unpack_from(f"<{ncomp}{fmt}", binary, off)
        if div and acc.get("normalized"):
            vals = tuple(v / div for v in vals)
        out.append(vals)
    return out


def _read_indices(doc: dict, binary: bytes, acc_index: int) -> list[int]:
    acc = doc["accessors"][acc_index]
    comp_type = acc.get("componentType")
    if comp_type not in _COMPONENTS or acc.get("type") != "SCALAR":
        raise _err("Indizes-Typ wird nicht unterstützt")
    fmt, size, _div = _COMPONENTS[comp_type]
    count = acc.get("count")
    view = doc["bufferViews"][acc["bufferView"]]
    stride = view.get("byteStride") or size
    start = int(view.get("byteOffset", 0)) + int(acc.get("byteOffset", 0))
    out = []
    for i in range(count):
        out.append(struct.unpack_from(f"<{fmt}", binary, start + i * stride)[0])
    return out


def _image_for_material(doc: dict, binary: bytes, material_index) -> object | None:
    from PIL import Image
    import io
    materials = doc.get("materials", [])
    if not isinstance(material_index, int) or not 0 <= material_index < len(materials):
        return None
    tex = materials[material_index].get("pbrMetallicRoughness", {}).get("baseColorTexture", {})
    tex_index = tex.get("index")
    textures = doc.get("textures", [])
    if not isinstance(tex_index, int) or not 0 <= tex_index < len(textures):
        return None
    source = textures[tex_index].get("source")
    images = doc.get("images", [])
    if not isinstance(source, int) or not 0 <= source < len(images):
        return None
    img_entry = images[source]
    if "bufferView" in img_entry:
        view = doc["bufferViews"][img_entry["bufferView"]]
        start = int(view.get("byteOffset", 0))
        data = binary[start:start + int(view["byteLength"])]
    elif isinstance(img_entry.get("uri"), str) and img_entry["uri"].startswith("data:"):
        import base64
        data = base64.b64decode(img_entry["uri"].split(",", 1)[1])
    else:
        raise _err("Bild verweist auf eine externe Datei")
    return Image.open(io.BytesIO(data)).convert("RGB")


def _uv_transform(doc: dict, material_index):
    """`KHR_texture_transform` der baseColorTexture als Funktion (u, v) → (u', v').

    gltfpack quantisiert UVs und legt dabei Skalierung/Verschiebung als KHR_texture_transform ab (gemessen 04.12.2026:
    scale ≈ 15.9, offset ≈ 0.002 an einer Ergebnis-GLB; ohne Anwendung tastet man nur die linke obere Ecke ab).
    Reihenfolge laut Spezifikation: Skalieren, Drehen, Verschieben – uv' = T · R · S · uv.
    """
    import math
    materials = doc.get("materials", [])
    ext = {}
    if isinstance(material_index, int) and 0 <= material_index < len(materials):
        tex = materials[material_index].get("pbrMetallicRoughness", {}).get("baseColorTexture", {})
        ext = tex.get("extensions", {}).get("KHR_texture_transform", {}) or {}
    sx, sy = (ext.get("scale") or [1.0, 1.0])[:2]
    ox, oy = (ext.get("offset") or [0.0, 0.0])[:2]
    rot = float(ext.get("rotation", 0.0) or 0.0)
    c, s_ = math.cos(rot), math.sin(rot)

    def apply(u: float, v: float) -> tuple[float, float]:
        u, v = u * sx, v * sy
        u, v = c * u + s_ * v, -s_ * u + c * v
        return (u + ox, v + oy)

    return apply


def read_mesh(glb_path: str | Path) -> Mesh:
    """Positionen (Welt), Dreiecke, UV und Textur-Bild aus einem unkomprimierten GLB lesen (mehrere Primitive zusammengefügt)."""
    data = Path(glb_path).read_bytes()
    doc, binary = read_glb(data)
    if binary is None:
        raise _err("GLB hat keinen BIN-Teil")
    nodes = doc.get("nodes", [])
    scenes = doc.get("scenes", [])
    if not scenes:
        raise _err("GLB hat keine Szene")
    scene = scenes[doc.get("scene", 0)]
    positions: list[tuple[float, float, float]] = []
    triangles: list[tuple[int, int, int]] = []
    uv: list[tuple[float, float]] = []
    image = None
    stack = [(i, _compose({})) for i in scene.get("nodes", [])]
    seen = 0
    while stack:
        index, parent = stack.pop()
        seen += 1
        if seen > 100000:
            raise _err("Knotenbaum zu groß oder zyklisch")
        node = nodes[index]
        world = _mul(parent, _compose(node))
        if "mesh" in node:
            mesh_entry = doc["meshes"][node["mesh"]]
            for prim in mesh_entry.get("primitives", []):
                attrs = prim.get("attributes", {})
                pos_acc = attrs.get("POSITION")
                if pos_acc is None:
                    continue
                base = len(positions)
                for p in _read_accessor(doc, binary, pos_acc):
                    positions.append(_apply(world, (p[0], p[1], p[2])))
                uv_acc = attrs.get("TEXCOORD_0")
                count_vertices = len(positions) - base
                if uv_acc is not None:
                    tf = _uv_transform(doc, prim.get("material"))
                    for v in _read_accessor(doc, binary, uv_acc):
                        uv.append(tf(v[0], v[1]))
                else:
                    uv.extend([(0.0, 0.0)] * count_vertices)
                if "indices" in prim:
                    idxs = _read_indices(doc, binary, prim["indices"])
                else:
                    idxs = list(range(count_vertices))
                for t in range(0, len(idxs) - len(idxs) % 3, 3):
                    triangles.append((idxs[t] + base, idxs[t + 1] + base, idxs[t + 2] + base))
                if image is None and "material" in prim:
                    image = _image_for_material(doc, binary, prim["material"])
        for child in node.get("children", []):
            stack.append((child, world))
    if not positions or not triangles:
        raise _err("GLB enthält kein brauchbares Mesh")
    return Mesh(positions=positions, triangles=triangles, uv=uv, image=image)
