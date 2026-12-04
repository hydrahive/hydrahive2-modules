"""3MF schreiben (S2a): ein Objekt, Druckfarbe je Dreieck über den **Standard-3MF**-Weg.

Warum so (Befund 04.12.2026, Till öffnete die erste Fassung in Bambu Studio: „Die 3MF-Datei stammt nicht von Bambu Lab,
nur Geometrie- und Farbdaten werden geladen“ und „59679 open edges“; belegt am Quelltext, raw `bbs_3mf.cpp` und
`Plater.cpp`, master, abgerufen 04.12.2026):

1. Eine Datei ohne Metadaten `Application = BambuStudio-…` gilt als **fremd** (`bbs_3mf.cpp` ~Z. 4626–4630,
   `m_is_bbl_3mf`). Bei fremden Dateien lädt Bambu Studio nur Geometrie und **Standard-3MF-Farben**
   (`Plater.cpp` ~Z. 13376–13400, `standard_3mf_to_textured_meshes`); `model_settings.config` mit `extruder` je Teil wird
   dabei verworfen (`object->config.erase("extruder")`). Den Bambu-Kopf fälschen wir **nicht** – wir sind kein
   Bambu-Programm, und ein gefälschter Kopf würde andere Prüfungen auslösen.
   → Farbe als **Standard-3MF**: `<m:colorgroup id="…"><m:color color="#RRGGBB"/>…</m:colorgroup>` in `<resources>`,
   am Objekt `pid`/`pindex` (Standardfarbe), je Dreieck `pid` + `p1` (+ `p2`/`p3` gleich) – genau das liest
   `_handle_start_triangle` (~Z. 4452–4500) für fremde Dateien ein. Bambu ordnet jeder Farbe ein Filament zu.
2. Die erste Fassung schrieb **jedes Dreieck mit eigenen drei Ecken** (59 679 Ecken bei 19 893 Dreiecken) – damit ist
   keine Kante mit einer Nachbarfläche verbunden, jede Kante gilt als offen. → Ecken werden hier **verschweißt**
   (gleiche Position = gleiche Ecke, auf 1 µm gerundet), dann ist das Netz so geschlossen wie die Eingabe.

Koordinaten: Der Aufrufer übergibt Ecken schon in 3MF-Konvention (Z oben, Millimeter, X/Y zentriert, Z-Minimum 0).
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape as _esc

from ..errors import Bild3dError

Vec3 = tuple[float, float, float]
Tri = tuple[int, int, int]

WELD_DECIMALS = 3            # 0,001 mm – Ecken auf dieser Rasterung gelten als dieselbe Ecke
COLOR_GROUP_ID = 2           # Objekt hat id 1

_CONTENT_TYPES = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n'
    '  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n'
    '  <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n'
    "</Types>\n"
)

_RELS = (
    '<?xml version="1.0" encoding="UTF-8"?>\n'
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n'
    '  <Relationship Target="/3D/3dmodel.model" Id="rel-1" '
    'Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n'
    "</Relationships>\n"
)

_NS_CORE = "http://schemas.microsoft.com/3dmanufacturing/core/2015/02"
_NS_MATERIAL = "http://schemas.microsoft.com/3dmanufacturing/material/2015/02"


def _err(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


def _hex6(color: str) -> str:
    h = color.strip().lstrip("#")
    if len(h) != 6 or any(c not in "0123456789abcdefABCDEF" for c in h):
        raise _err(f"keine Hex-Farbe: {color!r}")
    return "#" + h.upper()


def weld(vertices: list[Vec3], triangles: list[Tri], labels: list[int] | None = None
         ) -> tuple[list[Vec3], list[Tri], list[int]]:
    """Ecken mit gleicher Position (gerundet auf `WELD_DECIMALS`) zusammenlegen; entartete Dreiecke fallen (samt
    Farbe) weg. `labels` wird mitgeführt (ohne `labels`: leere Liste zurück)."""
    index: dict[tuple[float, float, float], int] = {}
    out_v: list[Vec3] = []
    remap: list[int] = []
    for x, y, z in vertices:
        key = (round(x, WELD_DECIMALS), round(y, WELD_DECIMALS), round(z, WELD_DECIMALS))
        i = index.get(key)
        if i is None:
            i = index[key] = len(out_v)
            out_v.append((x, y, z))
        remap.append(i)
    out_t: list[Tri] = []
    out_l: list[int] = []
    for k, (a, b, c) in enumerate(triangles):
        ra, rb, rc = remap[a], remap[b], remap[c]
        if ra != rb and rb != rc and ra != rc:
            out_t.append((ra, rb, rc))
            if labels is not None:
                out_l.append(labels[k])
    return out_v, out_t, out_l


def open_edges(triangles: list[Tri]) -> int:
    """Anzahl Kanten, die nicht an genau zwei Dreiecken hängen (0 = geschlossen) – wie Bambus „open edges“."""
    count: dict[tuple[int, int], int] = {}
    for a, b, c in triangles:
        for u, v in ((a, b), (b, c), (c, a)):
            k = (u, v) if u < v else (v, u)
            count[k] = count.get(k, 0) + 1
    return sum(1 for n in count.values() if n != 2)


def _model_xml(vertices: list[Vec3], triangles: list[Tri], labels: list[int], colors_hex: list[str],
               name: str) -> str:
    vertex_lines = [f'<vertex x="{x:.4f}" y="{y:.4f}" z="{z:.4f}"/>' for x, y, z in vertices]
    tri_lines = [f'<triangle v1="{a}" v2="{b}" v3="{c}" pid="{COLOR_GROUP_ID}" p1="{lab}"/>'
                 for (a, b, c), lab in zip(triangles, labels)]
    color_lines = [f'<m:color color="{c}"/>' for c in colors_hex]
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<model unit="millimeter" xml:lang="en-US" xmlns="{_NS_CORE}" xmlns:m="{_NS_MATERIAL}">\n'
        '  <metadata name="Application">HydraHive-3D-Werkstatt</metadata>\n'
        "  <resources>\n"
        f'    <m:colorgroup id="{COLOR_GROUP_ID}">\n      ' + "\n      ".join(color_lines) + "\n    </m:colorgroup>\n"
        f'    <object id="1" type="model" name="{_esc(name)}" pid="{COLOR_GROUP_ID}" pindex="0">\n'
        "      <mesh>\n"
        "        <vertices>\n          " + "\n          ".join(vertex_lines) + "\n        </vertices>\n"
        "        <triangles>\n          " + "\n          ".join(tri_lines) + "\n        </triangles>\n"
        "      </mesh>\n"
        "    </object>\n"
        "  </resources>\n"
        '  <build>\n    <item objectid="1"/>\n  </build>\n'
        "</model>\n"
    )


def write_3mf(path: str | Path, vertices: list[Vec3], triangles: list[Tri], labels: list[int],
              colors_hex: list[str], name: str) -> dict:
    """3MF nach `path` schreiben: ein geschweißtes Netz, Farbe je Dreieck (`labels[i]` = Index in `colors_hex`).

    Gibt `{"vertices", "triangles", "open_edges"}` des geschriebenen Netzes zurück.
    """
    if not triangles or len(labels) != len(triangles):
        raise _err("3MF: Dreiecke und Farbzuordnung passen nicht zusammen")
    if not colors_hex:
        raise _err("3MF ohne Farben")
    colors = [_hex6(c) for c in colors_hex]
    n = len(vertices)
    for (a, b, c), lab in zip(triangles, labels):
        if not (0 <= a < n and 0 <= b < n and 0 <= c < n):
            raise _err("Dreiecksindex außerhalb der Vertexliste")
        if not 0 <= lab < len(colors):
            raise _err("Farbindex außerhalb der Farbliste")
    wv, wt, wl = weld(vertices, triangles, labels)
    if not wt:
        raise _err("3MF: nach dem Verschweißen bleibt kein Dreieck übrig")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("3D/3dmodel.model", _model_xml(wv, wt, wl, colors, name))
    Path(path).write_bytes(buf.getvalue())
    return {"vertices": len(wv), "triangles": len(wt), "open_edges": open_edges(wt)}
