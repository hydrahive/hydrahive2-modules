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
   danach gilt für dieses Objekt 1 Blender-Unit = 1 mm. Die Höhe DIESES Schritts ist die „Figur-Höhe“
   (`figure_height_mm` im Bericht) – ein Sockel kommt danach ZUSÄTZLICH dazu (S1-Befund Fall C).
4. Voxel-Remesh (Modifier REMESH/VOXEL) anwenden → wasserdicht.
5. Optionaler Sockel (Box unter dem Modell, Grundfläche = Bounding-Box + 2 mm Rand): Boolean UNION, Solver
   MANIFOLD wenn vorhanden, sonst EXACT, danach erneuter Voxel-Remesh (`_print_bool.add_base`) – macht die
   Boolean-Naht vor der Triangulierung wieder wasserdicht (S1-Befund Fall C: sonst 5 non-manifold Kanten).
6. Optional hohl: Solidify wäre für Volumen falsch. Stattdessen: Kopie → eigener Voxel-Remesh → Vertices entlang
   ihrer Normale nach innen verschoben → Boolean DIFFERENCE. Schlägt eine Prüfung direkt danach fehl (Volumen,
   Kanten, Verhältnis Wandstärke/Abmessung), bleibt es **ehrlich** beim massiven Körper – „hohl nicht umgesetzt“
   als Warnung im Bericht (siehe `_print_bool.try_hollow`). *Vor* diesem Schritt wird eine Kopie des massiven
   Körpers gesichert (`massive_backup`), weil ein zweiter Fehler erst später auffällt (Punkt 8).
7. Zentrieren in X/Y, auf Z=0 absetzen, triangulieren (einheitlich für Bericht + beide Exporte).
8. **Selbstkontrolle hohl (S1-Befund Fall D):** Die Triangulierung (BEAUTY) kann auf der dünnwandigen Boolean-
   Geometrie selbst non-manifold Kanten erzeugen, obwohl `try_hollow` direkt nach seinem eigenen Boolean noch
   saubere 0 maß. Ein erneuter Voxel-Remesh an dieser Stelle würde die dünne Wand wieder zuschütten (gemessen:
   Volumen kehrt auf den massiven Wert zurück) – deshalb stattdessen: non-manifold Kanten NACH der Triangulierung
   zählen; sind es mehr als 0 UND war hohl „umgesetzt“, auf `massive_backup` zurückfallen (zentrieren,
   triangulieren, `hollow_done = False`, Warnung „hohl nicht sauber möglich – massiv belassen“). Ein vorhandener
   Sockel bleibt davon unberührt (der Rückfall betrifft nur den hohlen Innenkörper).
9. Prüfen mit bmesh: non-manifold Kanten, Volumen, Maße, Dreiecke, passt aufs H3C-Bett (330×320×325 mm).
10. Export STL (`bpy.ops.wm.stl_export`) und 3MF (kein eingebauter Exporter in 4.5 → von Hand als ZIP).
11. Bericht `<name>.print.json`.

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
    figure_height_mm = obj.dimensions.z            # vor dem Sockel: das ist die Figur allein (Bericht, Fall C)
    pmesh.voxel_remesh(obj, args.voxel_mm)

    obj, base_done = pbool.add_base(obj, args.base_mm, args.voxel_mm)

    massive_backup = pmesh.duplicate_object(obj) if args.hollow_mm > 0 else None
    obj, hollow_done = pbool.try_hollow(obj, args.hollow_mm, args.voxel_mm, warnings)

    pmesh.center_and_drop(obj)
    pmesh.triangulate(obj)

    # Selbstkontrolle hohl (Fall D): die Triangulierung kann non-manifold Kanten erzeugen, die `try_hollow` selbst
    # noch nicht sehen konnte. Erst jetzt, nach der ganzen Pipeline, zählt der Bericht ehrlich.
    if hollow_done and pmesh.count_non_manifold(obj) > 0:
        bpy.data.objects.remove(obj, do_unlink=True)
        obj = massive_backup
        pmesh.center_and_drop(obj)
        pmesh.triangulate(obj)
        hollow_done = False
        warnings.append("hohl nicht sauber möglich – massiv belassen")
    elif massive_backup is not None:
        bpy.data.objects.remove(massive_backup, do_unlink=True)

    report = pexport.build_report(obj, args, base_done, hollow_done, warnings, figure_height_mm)

    out_dir = Path(args.out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    pexport.export_stl(obj, out_dir / f"{args.name}.stl")
    pexport.export_3mf(obj, out_dir / f"{args.name}.3mf")
    pexport.write_report(report, out_dir / f"{args.name}.print.json")


if __name__ == "__main__":
    main()
