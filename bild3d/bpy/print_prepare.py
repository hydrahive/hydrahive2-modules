"""Läuft IN Blender 4.5 (`--python`, headless, Sandbox): macht ein GLB druckfertig (S1, Zieldokument bild3d.md 4.6).

Aufruf über `backend.printprep.prepare` → `hydrahive.system.blender_api.run_script`; Argumente kommen über
`sys.argv` nach `--`:

    --input <glb im Workspace> --out-dir <Ordner> --name <basis> --height-mm <float>
    [--voxel-mm 0.4] [--base-mm 0] [--hollow-mm 0]

Nur `bpy`/`bmesh`/`mathutils` und Python-Standardbibliothek (kein Netz, keine Pakete). Die Mesh-Schritte stehen in
`_print_mesh.py`, Boolean (Sockel/hohl) in `_print_bool.py` (lokaler Import – der Ordner `bpy/` wird komplett
schreibgeschützt eingeblendet), Bericht und Export in `_print_export.py`. Ablauf:

1. GLB importieren, alle Mesh-Objekte zu einem zusammenführen, Transformationen anwenden.
2. **Achsen (prüfen, nicht annehmen):** glTF ist Y-oben; Blenders `io_scene_gltf2`-Importer wandelt das selbst in
   Z-oben um. Wir drehen NICHT zusätzlich (das würde doppelt drehen), sondern prüfen danach die Ausdehnung in Z
   (`check_up_axis`) und melden eine Warnung, wenn die Form eher liegend wirkt.
3. Scene-Einheit auf Millimeter (Anzeige/Konvention); `scale_to_height` skaliert direkt in Blender-Einheiten –
   danach gilt für dieses Objekt 1 Blender-Unit = 1 mm.
4. Voxel-Remesh (Modifier REMESH/VOXEL) anwenden → wasserdicht.
5. Optionaler Sockel (Box unter dem Modell, Grundfläche = Bounding-Box + 2 mm Rand): Boolean UNION, Solver
   MANIFOLD wenn vorhanden, sonst EXACT.
6. Optional hohl: Solidify wäre für Volumen falsch. Stattdessen: Kopie → eigener Voxel-Remesh → Vertices entlang
   ihrer Normale nach innen verschoben → Boolean DIFFERENCE. Schlägt eine Prüfung danach fehl (Volumen, Kanten,
   Verhältnis Wandstärke/Abmessung), bleibt es **ehrlich** beim massiven Körper – „hohl nicht umgesetzt“ als
   Warnung im Bericht, kein Pfusch (siehe `_print_bool.try_hollow`).
7. Zentrieren in X/Y, auf Z=0 absetzen, triangulieren (einheitlich für Bericht + beide Exporte).
8. Prüfen mit bmesh: non-manifold Kanten, Volumen, Maße, Dreiecke, passt aufs H3C-Bett (330×320×325 mm).
9. Export STL (`bpy.ops.wm.stl_export`) und 3MF (kein eingebauter Exporter in 4.5 → von Hand als ZIP).
10. Bericht `<name>.print.json`.

Fehler (defekte Eingabe, zu flaches Mesh, …) werden nicht abgefangen: Sie laufen als Python-Exception durch bis zum
Blender-Exit-Code (`--python-exit-code 1`), das ist die Systemgrenze (`run_script`/`BlenderRunResult`), nicht hier.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import _print_bool as pbool  # noqa: E402
import _print_export as pexport  # noqa: E402
import _print_mesh as pmesh  # noqa: E402
import bpy  # noqa: E402


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    p = argparse.ArgumentParser()
    p.add_argument("--input", required=True)
    p.add_argument("--out-dir", required=True)
    p.add_argument("--name", required=True)
    p.add_argument("--height-mm", type=float, required=True)
    p.add_argument("--voxel-mm", type=float, default=0.4)
    p.add_argument("--base-mm", type=float, default=0.0)
    p.add_argument("--hollow-mm", type=float, default=0.0)
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    warnings: list[str] = []

    pmesh.clear_scene()
    pmesh.set_units_mm(bpy.context.scene)

    meshes = pmesh.import_glb(args.input)
    obj = pmesh.join_meshes(meshes)
    pmesh.check_up_axis(obj, warnings)

    pmesh.scale_to_height(obj, args.height_mm)
    pmesh.voxel_remesh(obj, args.voxel_mm)

    obj, base_done = pbool.add_base(obj, args.base_mm)
    obj, hollow_done = pbool.try_hollow(obj, args.hollow_mm, args.voxel_mm, warnings)

    pmesh.center_and_drop(obj)
    pmesh.triangulate(obj)

    report = pexport.build_report(obj, args, base_done, hollow_done, warnings)

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    pexport.export_stl(obj, out_dir / f"{args.name}.stl")
    pexport.export_3mf(obj, out_dir / f"{args.name}.3mf")
    pexport.write_report(report, out_dir / f"{args.name}.print.json")


if __name__ == "__main__":
    main()
