"""Nachbearbeitung eines rohen GLB (Zieldokument bild3d.md 4.3): vereinfachen, Normalen, ausrichten, Meshopt-Kompression.

`process(raw, max_triangles=…, height_m=…, timeout_s=…)` macht in dieser Reihenfolge:

1. Das GLB prüfen (`post.check_glb`), Dreiecke und Box aus dem JSON-Teil lesen. Externe Dateien (`uri` auf Pfade/URLs bei
   Puffern oder Bildern) werden abgelehnt: `gltfpack` würde sie sonst lesen und ins Ergebnis einbetten.
2. `gltfpack` (mitgeliefert unter `vendor/gltfpack/`, Prüfsummen aus `MANIFEST.json` vor jedem Lauf) mit `node` ohne Shell:
   `-si <Anteil>` auf die Zieldreieckszahl (liegt das Ergebnis über Ziel + 5 %, ein zweiter, schärferer Lauf mit `-sa`),
   `-cc` (Meshopt, stärkste Stufe), `-gn 90` (fehlende Normalen erzeugen). Texturen und PBR-Material bleiben, wie sie sind.
   *Entscheidung Normalen:* `gltfpack` erzeugt sie nach der Vereinfachung selbst und sie landen kompakt (oktaedrisch) im
   Meshopt-Strom; eigene Python-Normalen auf 20 000 Dreiecken brächten nur mehr Code. Fehlen sie danach doch, ist das ein Fehler.
   `node` läuft mit `--permission` (Lesen nur der gltfpack-Ordner und der Arbeitsordner, Schreiben nur der Arbeitsordner).
3. Ausrichten **nur im JSON**: ein neuer Wurzelknoten trägt Skalierung (einheitlich, Höhe → `height_m`) und Verschiebung
   (Unterkante auf Y=0, Mitte in X/Z); die bisherigen Wurzelknoten werden seine Kinder, die Geometrie bleibt unverändert.
   Die Achsenlage wird **nicht** korrigiert: Y gilt als oben (die Messung an der Hunyuan-Ausgabe gehört zu E2).

Die Box kommt aus `min`/`max` der POSITION-Zugriffe, verrechnet mit den Knoten-Transformen (auch bei ganzzahlig
quantisierten Positionen von `gltfpack`); das ist exakt, solange `min`/`max` stimmen und kein Knoten gedreht ist, sonst
eine obere Schranke.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import math
import os
import shutil
import struct
import tempfile
import time
from pathlib import Path

from . import color
from .errors import Bild3dError
from .post import MAX_GLB_BYTES, check_glb

GLTFPACK_DIR = Path(__file__).resolve().parents[1] / "vendor" / "gltfpack"
GLTFPACK_VERSION = "1.3.0"
CREASE_DEG = 90
TOLERANCE = 1.05                  # Ergebnis darf höchstens Ziel × 1,05 haben (P4)
FIRST_RATIO_FACTOR = 1.0          # nur für Tests (>1 erzwingt den zweiten Lauf)
MIN_TRIANGLES, MAX_TRIANGLES = 1000, 100000
_JSON_CHUNK, _BIN_CHUNK, _GLB_MAGIC = 0x4E4F534A, 0x004E4942, 0x46546C67
_NORMALIZED = {5120: 127.0, 5121: 255.0, 5122: 32767.0, 5123: 65535.0}
ROOT_NAME = "bild3d_root"


def _post(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


def find_node() -> str | None:
    """Pfad zu `node` oder None (wird in Tests ersetzt)."""
    return shutil.which("node")


# ---------- GLB lesen/schreiben ----------

def read_glb(data: bytes) -> tuple[dict, bytes | None]:
    """(JSON, BIN-Teil oder None). Kopf wurde vorher mit `check_glb` geprüft."""
    check_glb(data)
    pos, doc, binary = 12, None, None
    while pos + 8 <= len(data):
        length, kind = struct.unpack_from("<II", data, pos)
        body = data[pos + 8:pos + 8 + length]
        if len(body) != length:
            raise _post("GLB-Block ist abgeschnitten")
        if kind == _JSON_CHUNK and doc is None:
            try:
                doc = json.loads(body.decode("utf-8"))
            except (UnicodeDecodeError, ValueError):
                raise _post("GLB-JSON ist ungültig") from None
        elif kind == _BIN_CHUNK and binary is None:
            binary = bytes(body)
        pos += 8 + length + (-length % 4)
    if not isinstance(doc, dict):
        raise _post("GLB hat keinen JSON-Teil")
    return doc, binary


def write_glb(doc: dict, binary: bytes | None) -> bytes:
    text = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    text += b" " * (-len(text) % 4)
    body = struct.pack("<II", len(text), _JSON_CHUNK) + text
    if binary is not None:
        pad = b"\x00" * (-len(binary) % 4)
        body += struct.pack("<II", len(binary) + len(pad), _BIN_CHUNK) + binary + pad
    return struct.pack("<III", _GLB_MAGIC, 2, 12 + len(body)) + body


# ---------- Dreiecke und Box ----------

def _item(seq, index, what: str) -> dict:
    if not isinstance(seq, list) or not isinstance(index, int) or isinstance(index, bool) or not 0 <= index < len(seq):
        raise _post(f"GLB-Verweis auf {what} ungültig")
    item = seq[index]
    if not isinstance(item, dict):
        raise _post(f"GLB-Eintrag {what} ungültig")
    return item


def count_triangles(doc: dict) -> int:
    total = 0
    accessors = doc.get("accessors", [])
    for mesh in doc.get("meshes", []):
        for prim in mesh.get("primitives", []):
            mode = prim.get("mode", 4)
            if mode not in (4, 5, 6):
                continue
            if "indices" in prim:
                count = _item(accessors, prim["indices"], "Indizes").get("count")
            else:
                count = _item(accessors, prim.get("attributes", {}).get("POSITION"), "POSITION").get("count")
            if not isinstance(count, int) or count < 0:
                raise _post("GLB-Zugriff ohne gültige Anzahl")
            total += count // 3 if mode == 4 else max(count - 2, 0)
    return total


def _compose(node: dict) -> list[float]:
    """Spaltenweise 4×4-Matrix des Knotens (matrix oder T·R·S)."""
    if "matrix" in node:
        m = node["matrix"]
        if not (isinstance(m, list) and len(m) == 16 and all(isinstance(v, (int, float)) for v in m)):
            raise _post("Knoten-Matrix ungültig")
        return [float(v) for v in m]
    t = node.get("translation", [0, 0, 0])
    q = node.get("rotation", [0, 0, 0, 1])
    s = node.get("scale", [1, 1, 1])
    if not (len(t) == 3 and len(q) == 4 and len(s) == 3):
        raise _post("Knoten-Transform ungültig")
    x, y, z, w = (float(v) for v in q)
    n = math.sqrt(x * x + y * y + z * z + w * w) or 1.0
    x, y, z, w = x / n, y / n, z / n, w / n
    r = [1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
         2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
         2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y)]
    sx, sy, sz = (float(v) for v in s)
    return [r[0] * sx, r[1] * sx, r[2] * sx, 0, r[3] * sy, r[4] * sy, r[5] * sy, 0,
            r[6] * sz, r[7] * sz, r[8] * sz, 0, float(t[0]), float(t[1]), float(t[2]), 1]


def _mul(a: list[float], b: list[float]) -> list[float]:
    return [sum(a[k * 4 + r] * b[c * 4 + k] for k in range(4)) for c in range(4) for r in range(4)]


def _apply(m: list[float], p: tuple[float, float, float]) -> tuple[float, float, float]:
    return tuple(m[0 + i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i] for i in range(3))  # type: ignore[return-value]


def _local_box(doc: dict, accessor_index) -> tuple[list[float], list[float]]:
    acc = _item(doc.get("accessors"), accessor_index, "POSITION")
    lo, hi = acc.get("min"), acc.get("max")
    if not (isinstance(lo, list) and isinstance(hi, list) and len(lo) == len(hi) == 3
            and all(isinstance(v, (int, float)) and math.isfinite(v) for v in lo + hi)):
        raise _post("POSITION ohne gültiges min/max")
    if acc.get("normalized") and acc.get("componentType") in _NORMALIZED:
        div = _NORMALIZED[acc["componentType"]]
        lo = [max(v / div, -1.0) for v in lo]
        hi = [max(v / div, -1.0) for v in hi]
    return [float(v) for v in lo], [float(v) for v in hi]


def world_box(doc: dict) -> tuple[list[float], list[float]]:
    """Box (min, max) aller Meshes der Szene in Weltkoordinaten."""
    nodes = doc.get("nodes", [])
    scenes = doc.get("scenes", [])
    if not scenes:
        raise _post("GLB hat keine Szene")
    scene = _item(scenes, doc.get("scene", 0), "Szene")
    lo = [math.inf] * 3
    hi = [-math.inf] * 3
    stack = [(i, _compose({}), 0) for i in scene.get("nodes", [])]
    seen = 0
    while stack:
        index, parent, depth = stack.pop()
        seen += 1
        if depth > 64 or seen > 100000:
            raise _post("Knotenbaum zu tief oder zyklisch")
        node = _item(nodes, index, "Knoten")
        world = _mul(parent, _compose(node))
        if "mesh" in node:
            mesh = _item(doc.get("meshes"), node["mesh"], "Mesh")
            for prim in mesh.get("primitives", []):
                pos = prim.get("attributes", {}).get("POSITION")
                if pos is None:
                    continue
                a, b = _local_box(doc, pos)
                for corner in range(8):
                    p = (b[0] if corner & 1 else a[0], b[1] if corner & 2 else a[1], b[2] if corner & 4 else a[2])
                    q = _apply(world, p)
                    for i in range(3):
                        lo[i], hi[i] = min(lo[i], q[i]), max(hi[i], q[i])
        for child in node.get("children", []):
            stack.append((child, world, depth + 1))
    if not all(math.isfinite(v) for v in lo + hi):
        raise _post("GLB enthält keine Geometrie")
    return lo, hi


def inspect_glb(data: bytes) -> dict:
    """Dreiecke, Box und Eckdaten eines GLB (ohne etwas zu verändern)."""
    try:
        doc, _ = read_glb(data)
        lo, hi = world_box(doc)
        return {"triangles": count_triangles(doc), "box": {"min": lo, "max": hi}, "has_normals": _has_normals(doc),
                "images": len(doc.get("images", [])), "materials": len(doc.get("materials", []))}
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, RecursionError):
        raise _post("GLB-Inhalt ist ungültig") from None


def _has_normals(doc: dict) -> bool:
    prims = [p for m in doc.get("meshes", []) for p in m.get("primitives", []) if p.get("mode", 4) in (4, 5, 6)]
    return bool(prims) and all("NORMAL" in p.get("attributes", {}) for p in prims)


def _reject_external(doc: dict) -> None:
    for i, buf in enumerate(doc.get("buffers", [])):
        if "uri" in buf and not str(buf["uri"]).startswith("data:"):
            raise _post("GLB verweist auf eine externe Puffer-Datei")
    for img in doc.get("images", []):
        if "uri" in img and not str(img["uri"]).startswith("data:"):
            raise _post("GLB verweist auf eine externe Bild-Datei")


# ---------- Ausrichten ----------

def align(doc: dict, height_m: float) -> dict:
    """Neuen Wurzelknoten mit Skalierung und Verschiebung anlegen; gibt Maßstab, Verschiebung und die neue Box zurück."""
    lo, hi = world_box(doc)
    height = hi[1] - lo[1]
    if not height > 1e-9:
        raise _post("Das Modell hat keine Höhe")
    s = height_m / height
    t = [-s * (lo[0] + hi[0]) / 2, -s * lo[1], -s * (lo[2] + hi[2]) / 2]
    scene = doc["scenes"][doc.get("scene", 0)]
    nodes = doc.setdefault("nodes", [])
    nodes.append({"name": ROOT_NAME, "children": list(scene.get("nodes", [])), "translation": t, "scale": [s, s, s]})
    scene["nodes"] = [len(nodes) - 1]
    box_min = [s * (lo[0] - (lo[0] + hi[0]) / 2), 0.0, s * (lo[2] - (lo[2] + hi[2]) / 2)]
    box_max = [s * (hi[0] - (lo[0] + hi[0]) / 2), height_m, s * (hi[2] - (lo[2] + hi[2]) / 2)]
    return {"scale": s, "translation": t, "box": {"min": box_min, "max": box_max}}


# ---------- gltfpack ----------

def verify_gltfpack(directory: Path = GLTFPACK_DIR) -> None:
    """Jede Datei der mitgelieferten Kopie gegen `MANIFEST.json` prüfen."""
    try:
        manifest = json.loads((directory / "MANIFEST.json").read_text(encoding="utf-8"))
        files = manifest["files"]
        if manifest.get("version") != GLTFPACK_VERSION or not files:
            raise ValueError
        for name, digest in files.items():
            if "/" in name or name.startswith("."):
                raise ValueError
            if hashlib.sha256((directory / name).read_bytes()).hexdigest() != digest:
                raise _post(f"gltfpack-Datei `{name}` stimmt nicht mit dem Manifest überein")
        if "cli.js" not in files or "library.wasm" not in files:
            raise ValueError
    except Bild3dError:
        raise
    except (OSError, ValueError, KeyError, TypeError):
        raise _post("gltfpack-Kopie fehlt oder das Manifest ist ungültig") from None


async def _run_gltfpack(node: str, work: Path, args: list[str], deadline: float) -> None:
    out = work / "out.glb"
    out.unlink(missing_ok=True)
    cmd = [node, "--permission", f"--allow-fs-read={GLTFPACK_DIR}", f"--allow-fs-read={work}", f"--allow-fs-write={work}",
           str(GLTFPACK_DIR / "cli.js"), "-i", str(work / "in.glb"), "-o", str(out), *args]
    env = {"PATH": "/usr/bin:/bin", "LANG": "C.UTF-8", "HOME": str(work)}
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
            cwd=work, env=env)
    except FileNotFoundError:
        raise Bild3dError("bild3d_node_missing") from None
    except OSError as exc:
        raise _post(f"node startet nicht ({exc.__class__.__name__})") from None
    try:
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise asyncio.TimeoutError
        _, stderr = await asyncio.wait_for(proc.communicate(), timeout=remaining)
    except asyncio.TimeoutError:
        raise Bild3dError("bild3d_timeout", "Nachbearbeitung") from None
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()
    if proc.returncode != 0 or not out.is_file():
        tail = stderr.decode("utf-8", "replace").strip().replace(str(work), "<arbeit>")[-200:]
        raise _post(f"gltfpack ist fehlgeschlagen: {tail}")


def _read_output(work: Path) -> bytes:
    path = work / "out.glb"
    if path.stat().st_size > MAX_GLB_BYTES:
        raise _post("Ergebnis ist zu groß")
    data = path.read_bytes()
    check_glb(data)
    return data


# ---------- Hauptfunktion ----------

async def process(raw: bytes, *, max_triangles: int, height_m: float, timeout_s: float,
                  image: bytes | None = None) -> tuple[bytes, dict]:
    """Rohes GLB nachbearbeiten. Rückgabe: (neues GLB, Messwerte). Fehler sind `Bild3dError`.

    Mit `image` (Bytes des Eingabebilds) bekommt das Modell vor dem Vereinfachen Farbe (`color.apply`: Projektion von vorn,
    eingebettete Textur). Ohne `image`, oder wenn das Modell die Projektion nicht zulässt, bleibt es grau (kein Fehler).
    """
    if not isinstance(max_triangles, int) or isinstance(max_triangles, bool) or not MIN_TRIANGLES <= max_triangles <= MAX_TRIANGLES:
        raise Bild3dError("bild3d_bad_input", f"max_triangles muss zwischen {MIN_TRIANGLES} und {MAX_TRIANGLES} liegen")
    if not isinstance(height_m, (int, float)) or isinstance(height_m, bool) or not 0 < height_m <= 1000 or not math.isfinite(height_m):
        raise Bild3dError("bild3d_bad_input", "height_m muss größer als 0 und höchstens 1000 sein")
    if not isinstance(timeout_s, (int, float)) or isinstance(timeout_s, bool) or not 0 < timeout_s <= 3600:
        raise Bild3dError("bild3d_bad_input", "timeout_s ungültig")
    started = time.monotonic()
    deadline = started + float(timeout_s)

    check_glb(raw)
    try:
        doc, _ = read_glb(raw)
        _reject_external(doc)
        tri_in = count_triangles(doc)
        box_in = world_box(doc)
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, RecursionError):
        raise _post("GLB-Inhalt ist ungültig") from None
    if tri_in == 0:
        raise _post("Das Modell hat keine Dreiecke")

    node = find_node()
    if not node:
        raise Bild3dError("bild3d_node_missing")
    verify_gltfpack()

    raw_in = len(raw)
    paint = {"textured": False, "reason": "kein Eingabebild"}
    if image is not None:
        try:
            doc_raw, bin_raw = read_glb(raw)
            new_bin, paint = await asyncio.to_thread(color.apply, doc_raw, bin_raw, image)
            if paint["textured"]:
                raw = write_glb(doc_raw, new_bin)           # UV und Textur sitzen im Roh-Mesh; gltfpack nimmt sie mit
        except Bild3dError as err:                          # Bild nicht lesbar: grau, kein Grund zum Scheitern
            paint = {"textured": False, "reason": err.detail or "Farbe nicht möglich"}
        except (KeyError, TypeError, ValueError, IndexError, AttributeError, RecursionError):
            paint = {"textured": False, "reason": "Farbe nicht möglich (Aufbau des Modells)"}

    limit = max_triangles * TOLERANCE
    common = ["-cc", "-gn", str(CREASE_DEG)]
    ratio = min(1.0, max_triangles / tri_in * FIRST_RATIO_FACTOR) if tri_in > max_triangles else None
    attempts: list[list[str]] = []
    work = Path(tempfile.mkdtemp(prefix="bild3d-mesh-")).resolve()
    try:
        os.chmod(work, 0o700)
        (work / "in.glb").write_bytes(raw)
        args = ([] if ratio is None else ["-si", f"{ratio:.6f}"]) + common
        attempts.append(args)
        await _run_gltfpack(node, work, args, deadline)
        packed = _read_output(work)
        pdoc, pbin = read_glb(packed)
        tri_out = count_triangles(pdoc)
        if ratio is not None and tri_out > limit:
            ratio2 = max(1e-4, ratio * max_triangles / tri_out * 0.97)
            args = ["-si", f"{ratio2:.6f}", "-sa"] + common
            attempts.append(args)
            await _run_gltfpack(node, work, args, deadline)
            packed = _read_output(work)
            pdoc, pbin = read_glb(packed)
            tri_out = count_triangles(pdoc)
            if tri_out > limit:
                raise _post(f"Vereinfachung erreicht das Ziel nicht ({tri_out} > {max_triangles})")
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, RecursionError):
        raise _post("Ergebnis von gltfpack ist ungültig") from None
    finally:
        shutil.rmtree(work, ignore_errors=True)

    try:
        if not _has_normals(pdoc):
            raise _post("Normalen fehlen im Ergebnis")
        info = align(pdoc, float(height_m))
    except (KeyError, TypeError, ValueError, IndexError, AttributeError, RecursionError):
        raise _post("Ergebnis von gltfpack ist ungültig") from None
    result = write_glb(pdoc, pbin)
    check_glb(result)
    stats = {
        "triangles_in": tri_in, "triangles_out": tri_out, "bytes_in": raw_in, "bytes_out": len(result),
        "box_in": {"min": box_in[0], "max": box_in[1]}, "box": info["box"], "height_m": float(height_m),
        "scale": info["scale"], "translation": info["translation"], "normals": "vorhanden" if _has_normals(doc) else "gltfpack",
        "gltfpack_version": GLTFPACK_VERSION, "gltfpack_args": attempts[-1], "attempts": len(attempts),
        "duration_s": round(time.monotonic() - started, 2),
        "textured": bool(paint["textured"]), "texture_px": paint.get("texture_px"), "color_reason": paint.get("reason", ""),
    }
    return result, stats
