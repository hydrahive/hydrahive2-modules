"""3MF schreiben (S2a Teil 2): ein Objekt, pro Druckfarbe ein Teil (`part` mit Dreiecksbereich). `Metadata/model_settings.config`
ordnet jedem Teil einen Extruder zu (Weg „a“ aus `bild3d-studio.md` 3.4/4: „je Farbe ein Teil, gemeinsames Objekt, je Teil
`extruder`“). Format nach Bambu-Studio-Quelltext (Context7, `bbs_3mf.cpp`, abgefragt 03.12.2026) – **noch nicht in Bambu
Studio selbst geprüft** (Till prüft den Rundlauf, siehe Hilfe-Artikel und Zieldokument 3.4/10).

Aufbau `3D/3dmodel.model` (Standard-3MF-Kern + Bambu-üblicher Namensraum):
- EIN `<object id="1" type="model">` mit EINEM `<mesh>`: `vertices` sind alle Teile hintereinander (globaler Index),
  `triangles` ebenso (mit Vertex-Offset je Teil). Reihenfolge der Teile = Reihenfolge in `parts`.
- `Metadata/model_settings.config`: `<object id="1">` mit je einem `<part id="…" subtype="normal_part" firstid="…"
  lastid="…">` pro Teil (Dreiecksindex-Bereich in der globalen Liste) und `<metadata key="extruder" value="N"/>`
  (1-basiert, 1..Anzahl Teile).

Quelle (Context7, `/bambulab/bambustudio`, Abfragen "model_settings.config object part extruder _add_object_config" und
"PART_TAG OBJECT_TAG SUBTYPE_ATTR component objectid volume mesh part normal_part", 03.12.2026, aus `bbs_3mf.cpp`):
- `_add_model_config_file_to_archive`: je Objekt `<metadata key="extruder" .../>`, je Volume (Part) verschachtelt ein
  `<part>`-Element mit eigenen `<metadata>`-Einträgen ("stores volume's config data").
- Konstanten: `OBJECT_TAG="object"`, `VOLUME_TAG="volume"`, `PART_TAG="part"`, `CONFIG_TAG="config"`.
- `ModelVolume::type_from_string`: `subtype="normal_part"` → normales Teil (kein Modifier/Support/Negativ).
- `firstid`/`lastid` sind **0-basiert und inklusiv** – belegt im Quelltext (Buddy, 04.12.2026, raw bbs_3mf.cpp master):
  Z. 5943 prüft `geo_tri_count <= last_triangle_id` als Fehler, Z. 5961 nimmt `begin()+first … begin()+last+1`.
  Achtung Z. 4919: `if (last_triangle_id > 0)` – ein Teil mit `lastid="0"` (nur Dreieck 0) würde als Sub-Objekt-Verweis
  gelesen. Darum steht in `write_3mf` das größte Teil vorn (das erste Teil hat damit nie nur ein Dreieck, solange es
  mehr als ein Dreieck gibt); ein Modell mit insgesamt einem Dreieck wird abgelehnt.
- Beim Import ordnet Bambu Studio eindeutigen Farben (`pid`/`pindex`) eine 1-basierte Extruder-Nummer zu und klemmt sie auf
  die vorhandenen Filamente; die Filamentfarbe selbst wird **nicht** aus dem 3MF übernommen (Till stellt sie in Bambu
  Studio ein – deshalb reicht hier reines `extruder`, es muss keine Standard-3MF-Farbe/`basematerials` geschrieben werden).

Koordinaten: Der Aufrufer (`pipeline.py`) übergibt `vertices_mm` schon in 3MF-Konvention (Z oben, Millimeter, X/Y zentriert,
Z-Minimum 0). Die Drehung von glTF (Y oben) dorthin ist `(x, y, z) → (x, -z, y)` – diese Matrix hat Determinante **+1**
(reine Drehung um die X-Achse, keine Spiegelung), die Dreieckswindung bleibt also erhalten und wird hier nicht umgekehrt.
"""
from __future__ import annotations

import io
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape as _esc

from ..errors import Bild3dError

Vec3 = tuple[float, float, float]
Tri = tuple[int, int, int]
Part = tuple[list[Vec3], list[Tri]]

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


def _err(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


def _validate(parts: list[Part], colors_hex: list[str]) -> None:
    if not parts:
        raise _err("3MF ohne Teile")
    if len(parts) != len(colors_hex):
        raise _err("Anzahl Teile und Farben stimmt nicht überein")
    for vertices, triangles in parts:
        if not vertices or not triangles:
            raise _err("Teil ohne Geometrie")
        n = len(vertices)
        for a, b, c in triangles:
            if not (0 <= a < n and 0 <= b < n and 0 <= c < n):
                raise _err("Dreiecksindex außerhalb der Vertexliste")


def _model_xml(parts: list[Part], name: str) -> tuple[str, list[tuple[int, int]]]:
    """`3D/3dmodel.model`-Text und je Teil den (inklusiven) 0-basierten Dreiecksindex-Bereich in der globalen Liste."""
    vertex_lines: list[str] = []
    triangle_lines: list[str] = []
    ranges: list[tuple[int, int]] = []
    vertex_offset = 0
    for vertices, triangles in parts:
        first = len(triangle_lines)
        for x, y, z in vertices:
            vertex_lines.append(f'<vertex x="{x:.6f}" y="{y:.6f}" z="{z:.6f}"/>')
        for a, b, c in triangles:
            triangle_lines.append(f'<triangle v1="{a + vertex_offset}" v2="{b + vertex_offset}" v3="{c + vertex_offset}"/>')
        ranges.append((first, len(triangle_lines) - 1))
        vertex_offset += len(vertices)
    body = (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<model unit="millimeter" xml:lang="en-US" '
        'xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n'
        "  <resources>\n"
        f'    <object id="1" type="model" name="{_esc(name)}">\n'
        "      <mesh>\n"
        "        <vertices>\n          " + "\n          ".join(vertex_lines) + "\n        </vertices>\n"
        "        <triangles>\n          " + "\n          ".join(triangle_lines) + "\n        </triangles>\n"
        "      </mesh>\n"
        "    </object>\n"
        "  </resources>\n"
        '  <build>\n    <item objectid="1"/>\n  </build>\n'
        "</model>\n"
    )
    return body, ranges


def _settings_xml(ranges: list[tuple[int, int]], colors_hex: list[str], name: str) -> str:
    """`Metadata/model_settings.config`: je Teil ein `<part>` mit Dreiecksbereich und `extruder` 1..N."""
    parts_xml: list[str] = []
    for i, ((first, last), hex_color) in enumerate(zip(ranges, colors_hex), start=1):
        parts_xml.append(
            f'    <part id="{i}" subtype="normal_part" firstid="{first}" lastid="{last}">\n'
            f'      <metadata key="name" value="{_esc(f"Teil {i} ({hex_color})")}"/>\n'
            f'      <metadata key="extruder" value="{i}"/>\n'
            "    </part>"
        )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<config>\n"
        '  <object id="1">\n'
        f'    <metadata key="name" value="{_esc(name)}"/>\n'
        + "\n".join(parts_xml) + "\n"
        "  </object>\n"
        "</config>\n"
    )


def write_3mf(path: str | Path, parts: list[Part], colors_hex: list[str], name: str) -> None:
    """3MF nach `path` schreiben: ein Objekt, je `parts`-Eintrag ein Teil mit Extruder `1..len(parts)`.

    `parts`: Liste von `(vertices_mm, triangles)`, `vertices_mm` schon in 3MF-Konvention (Z oben, mm, siehe Modul-Doku
    oben). `colors_hex`: eine Hex-Farbe je Teil (nur für den Teilnamen – Bambu Studio übernimmt keine Farbe aus dem 3MF).
    """
    _validate(parts, colors_hex)
    if sum(len(t) for _v, t in parts) < 2:
        raise ValueError("3MF braucht mindestens zwei Dreiecke")
    # Bambu liest `lastid="0"` nicht als Bereich (bbs_3mf.cpp Z. 4919) → größtes Teil zuerst ablegen.
    # Die Extruder-Nummer bleibt die ursprüngliche Position (1..N), nur die Lage im Mesh ändert sich.
    order = sorted(range(len(parts)), key=lambda i: -len(parts[i][1]))
    model_xml, ranges_sorted = _model_xml([parts[i] for i in order], name)
    ranges = [None] * len(parts)
    for pos, i in enumerate(order):
        ranges[i] = ranges_sorted[pos]
    settings_xml = _settings_xml(ranges, colors_hex, name)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", _CONTENT_TYPES)
        zf.writestr("_rels/.rels", _RELS)
        zf.writestr("3D/3dmodel.model", model_xml)
        zf.writestr("Metadata/model_settings.config", settings_xml)
    Path(path).write_bytes(buf.getvalue())
