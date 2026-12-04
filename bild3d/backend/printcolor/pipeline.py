"""Pipeline (S2a Teil 2): aus einem fertigen, texturierten GLB im Workspace (`models/<name>.glb`) 3MF, Vorschau-GLB und
JSON erzeugen. Bindet `glb_read`, `colors`, `islands` (Teil 1) und `threemf`, `preview` (Teil 2) zusammen.

Ablauf `run`:
1. GLB mit `glb_read.unpack` in einen Temp-Ordner unter `models/.tmp/<uuid>` entpacken (unkomprimiertes GLB, lesbar ohne
   Dekoder); danach werden `in.glb`/`out.glb` einzeln mit `unlink` entfernt und der Temp-Ordner mit `rmdir` (kein
   `shutil.rmtree`).
2. `glb_read.read_mesh` liest Positionen (glTF, Y oben), Dreiecke, UV und Texturbild.
3. `colors.tri_colors` liest je Dreieck eine Farbe; `colors.kmeans_lab` (ohne Palette) oder `colors.map_palette` (mit
   vorgegebener Palette) teilt sie in höchstens `colors`/`len(palette)` Gruppen ein.
4. Koordinaten werden auf 3MF-Konvention gebracht: glTF Y oben → Z oben per `(x, y, z) → (x, -z, y)` (reine Drehung,
   Determinante +1, die Dreieckswindung bleibt erhalten – siehe Kommentar in `threemf.py`), dann auf `height_mm`
   skaliert, X/Y zentriert, Z-Minimum auf 0 verschoben.
5. Flächen je Dreieck (in mm², nach der Skalierung) gehen in `islands.smooth`: Standardschwelle 1 % der Gesamtfläche
   (Zieldokument `bild3d-studio.md` 3.4/4: „kleine Farbinseln werden geglättet“), überschreibbar mit `min_island_mm2`.
6. Farben ohne verbliebene Dreiecke werden entfernt (dichte Neunummerierung). Mit `print_model_rel` werden die Farben
   auf das geschlossene STL aus print_prepare übertragen (transfer.py); das 3MF trägt die Farbe je Dreieck (Standard-3MF).
7. `threemf.write_3mf` und `preview.write_preview_glb` schreiben nach `models/<name>.colors.3mf` und `…colors.glb`;
   die Flächenstatistik der Vorschau geht zusätzlich in `models/<name>.colors.json`.
"""
from __future__ import annotations

import json
import os
import time
import uuid
from pathlib import Path

from .. import clock
from ..errors import Bild3dError
from ..paths import models_dir, resolve_inside
from . import glb_read, islands, threemf, transfer
from .colors import kmeans_lab, map_palette, tri_colors
from .preview import triangle_areas, write_preview_glb

DEFAULT_COLORS = 4
DEFAULT_HEIGHT_MM = 100.0
SMOOTH_FRACTION = 0.01           # 1 % der Gesamtfläche – Standardschwelle (0,2 % ließ an der Roboter-Probe starke Flecken)


def _err(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


def _to_hex(rgb: tuple[float, float, float]) -> str:
    r, g, b = (max(0, min(255, round(c))) for c in rgb)
    return f"#{r:02x}{g:02x}{b:02x}"


def _to_3mf_coords(positions: list[tuple[float, float, float]], height_mm: float) -> list[tuple[float, float, float]]:
    """glTF (Y oben) → 3MF (Z oben, mm): `(x, -z, y)`, dann Höhe, Zentrierung X/Y, Z-Minimum 0."""
    rotated = [(x, -z, y) for x, y, z in positions]
    lo = [min(p[i] for p in rotated) for i in range(3)]
    hi = [max(p[i] for p in rotated) for i in range(3)]
    height_raw = hi[2] - lo[2]
    if not height_raw > 1e-9:
        raise _err("Modell hat keine Höhe")
    scale = height_mm / height_raw
    cx, cy = (lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0
    return [(scale * (x - cx), scale * (y - cy), scale * (z - lo[2])) for x, y, z in rotated]


def _height_mm_default(workspace: Path, name: str) -> float:
    """Höhe aus `models/<name>.json` (`height_m` × 1000), sonst `DEFAULT_HEIGHT_MM`."""
    json_path = workspace / "models" / f"{name}.json"
    try:
        info = json.loads(json_path.read_text(encoding="utf-8"))
        height_m = info.get("height_m")
        if isinstance(height_m, (int, float)) and height_m > 0:
            return float(height_m) * 1000.0
    except (OSError, ValueError):
        pass
    return DEFAULT_HEIGHT_MM


def _cleanup_tmp(tmp_dir: Path) -> None:
    """Nur die eigenen Dateien entfernen, nie `shutil.rmtree`."""
    for filename in ("in.glb", "out.glb"):
        try:
            (tmp_dir / filename).unlink(missing_ok=True)
        except OSError:
            pass
    try:
        os.rmdir(tmp_dir)
    except OSError:
        pass


def run(workspace: Path, model_rel: str, *, colors: int = DEFAULT_COLORS, palette: list[str] | None = None,
        min_island_mm2: float | None = None, height_mm: float | None = None,
        print_model_rel: str | None = None) -> dict:
    """GLB `model_rel` (im Workspace) in Druckfarben zerlegen; Ergebnisse nach `models/<name>.colors.*` schreiben.

    Gibt die Pfade (relativ zum Workspace) und die Farbstatistik zurück.
    """
    workspace = Path(workspace).resolve()
    glb_path = resolve_inside(workspace, model_rel)
    name = Path(model_rel).stem
    if height_mm is None:
        height_mm = _height_mm_default(workspace, name)

    folder = models_dir(workspace)
    tmp_dir = folder / ".tmp" / uuid.uuid4().hex
    tmp_dir.mkdir(parents=True, exist_ok=True)
    try:
        unpacked = glb_read.unpack(glb_path, tmp_dir)
        mesh = glb_read.read_mesh(unpacked)
    finally:
        _cleanup_tmp(tmp_dir)

    tri_cols = tri_colors(mesh, mesh.image)
    if palette:
        labels = map_palette(tri_cols, palette)
        colors_hex = list(palette)
    else:
        labels, centers = kmeans_lab(tri_cols, k=colors)
        colors_hex = [_to_hex(c) for c in centers]

    positions_mm = _to_3mf_coords(mesh.positions, height_mm)
    areas = triangle_areas(positions_mm, mesh.triangles)
    total_area = sum(areas) or 1.0
    min_area = min_island_mm2 if min_island_mm2 is not None else total_area * SMOOTH_FRACTION
    labels = islands.smooth(mesh.triangles, labels, areas, min_area)

    used = sorted(set(labels))
    remap = {old: new for new, old in enumerate(used)}
    labels = [remap[lbl] for lbl in labels]
    colors_hex = [colors_hex[old] for old in used]


    threemf_path = folder / f"{name}.colors.3mf"
    preview_path = folder / f"{name}.colors.glb"
    json_path = folder / f"{name}.colors.json"

    # Ausgabe-Netz: ohne `print_model` das texturierte Netz selbst (nicht geschlossen, Bambu meldet offene Kanten);
    # mit `print_model` (STL aus `print_prepare`, geschlossen) wird die Farbe darauf übertragen (transfer.py).
    out_v, out_t, out_labels = positions_mm, mesh.triangles, labels
    if print_model_rel:
        stl_path = resolve_inside(workspace, print_model_rel)
        if stl_path.suffix.lower() != ".stl":
            raise _err("print_model muss eine .stl aus print_prepare sein")
        raw_v, raw_t = transfer.read_binary_stl(stl_path)
        out_v, out_t, _ = threemf.weld(raw_v, raw_t)
        src_v = transfer.align_source(positions_mm, out_v)
        out_labels = transfer.transfer_labels(src_v, mesh.triangles, labels, out_v, out_t)

    mesh_info = threemf.write_3mf(threemf_path, out_v, out_t, out_labels, colors_hex, name)
    # Vorschau ist glTF (Y oben, Meter) – nicht die 3MF-Koordinaten (Z oben, mm) einsetzen, sonst liegt die Figur im
    # Viewer gekippt (gemessen 04.12.2026). Rückdrehung von (x, -z, y): (x, y3, z3) → (x, z3, -y3), mm → m.
    positions_view = [(x / 1000.0, z / 1000.0, -y / 1000.0) for x, y, z in out_v]
    stats = write_preview_glb(str(preview_path), positions_view, out_t, out_labels, colors_hex, area_scale=1e6)

    info = {
        "source": model_rel, "name": name, "height_mm": height_mm, "colors": stats["colors"],
        "total_area_mm2": stats["total_area_mm2"], "triangles": len(out_t), "print_model": print_model_rel,
        "print_mesh": mesh_info,                     # geschweißtes 3MF-Netz: Ecken, Dreiecke, offene Kanten
        "created_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(clock.now())),
    }
    json_path.write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding="utf-8")

    return {
        "threemf": f"models/{name}.colors.3mf", "preview": f"models/{name}.colors.glb",
        "json": f"models/{name}.colors.json", "colors": stats["colors"],
    }
