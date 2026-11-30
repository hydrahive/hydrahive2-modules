"""Farbe für rohe Modelle: Eingabebild von vorn auf das Mesh projizieren und als Textur einbetten (Zieldokument bild3d.md 4.5).

Die Rohausgabe des Modells (Hunyuan 3D 2.1) hat nur `POSITION`: keine UV, keine Normalen, kein Material. Dieses Modul schreibt
**auf das rohe, noch unkomprimierte Mesh** eine UV-Koordinate je Vertex und hängt Bild und Material an. `gltfpack` (in
`mesh.process`) nimmt UV und Textur bei der Vereinfachung mit.

Ansatz – planare Projektion von vorn (Blick entlang −Z, Vorderseite bei +Z, X nach rechts, Y nach oben):

1. **Objekt im Bild finden** (`object_rect`): bei einem Bild mit Alpha-Kanal aus dem Alpha, sonst aus dem Abstand zur
   Hintergrundfarbe (Hintergrund je Zeile aus den Rändern links und rechts, so geht auch ein Farbverlauf von oben nach unten).
   Findet sich nichts Brauchbares, gilt das ganze Bild.
2. **Zuschneiden und verkleinern:** Die Textur ist genau dieser Ausschnitt (längste Seite höchstens `MAX_TEXTURE_PX`).
3. **Hintergrund ausfüllen** (`bleed`): Die Silhouette des Meshes passt nie pixelgenau zu der des Bildes. Damit am Rand kein
   Hintergrund durchscheint, wird die Farbe des Objekts nach außen fortgesetzt (Push-Pull über verkleinerte Stufen).
4. **UV:** `u = (x − x_min) / Breite`, `v = (y_max − y) / Höhe` aus der Box des Meshes (glTF: v = 0 ist oben im Bild).
   Das Mesh füllt damit genau den Bildausschnitt des Objekts.
5. Material: `baseColorTexture`, `metallicFactor` 0, `roughnessFactor` 0,8; Textur als JPEG (Qualität 90) eingebettet.

Ehrliche Grenzen: Die Rückseite bekommt dieselbe Projektion (von hinten gesehen gespiegelt), Flächen, die seitlich zur Kamera
stehen, sind gestreckt, und alles, was vorn verdeckt ist, hat die Farbe der Verdeckung. Es ist eine Näherung, kein Backen von
Farben für jede Ansicht.

Ein Modell, das schon `TEXCOORD_0` hat, bleibt unverändert. Ein Aufbau, den die Projektion nicht sicher versteht (Knoten mit
Transformation, komprimierte oder quantisierte Positionen, mehrere Puffer), bekommt keine Farbe – `apply` meldet dann den Grund,
das Modell bleibt grau, es ist kein Fehler.
"""
from __future__ import annotations

import io
import statistics
import struct

from .errors import Bild3dError

MAX_TEXTURE_PX = 1024
JPEG_QUALITY = 90
ROUGHNESS = 0.8
BG_DIFF = 28                  # Abstand zur Hintergrundfarbe, ab dem ein Pixel zum Objekt gehört
ALPHA_MIN = 16
MIN_AREA, MAX_AREA = 0.02, 0.98   # Anteil der Bildfläche, in dem ein Objekt-Rechteck glaubhaft ist
_FLOAT, _VEC3, _VEC2 = 5126, "VEC3", "VEC2"
_ARRAY_MAX_BYTES = 256 * 1024 * 1024


def _bad(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_post_failed", detail)


# ---------- Objekt im Bild ----------

def _mask_from_alpha(img):
    alpha = img.getchannel("A")
    if alpha.getextrema()[0] >= 250:
        return None                                      # Alpha vorhanden, aber überall undurchsichtig
    return alpha.point(lambda a: 255 if a > ALPHA_MIN else 0)


def _mask_from_background(rgb):
    """Maske aus dem Abstand zum Hintergrund; Hintergrund je Zeile aus den drei äußeren Pixeln links und rechts."""
    from PIL import Image, ImageFilter

    scale = max(1, max(rgb.size) // 192)
    small = rgb.resize((max(8, rgb.width // scale), max(8, rgb.height // scale)), Image.BOX)
    width, height = small.size
    px = small.load()
    mask = Image.new("L", small.size)
    mp = mask.load()
    for y in range(height):
        edge = [px[x, y] for x in (0, 1, 2, width - 3, width - 2, width - 1)]
        bg = [statistics.median(c[i] for c in edge) for i in range(3)]
        for x in range(width):
            p = px[x, y]
            mp[x, y] = 255 if max(abs(p[0] - bg[0]), abs(p[1] - bg[1]), abs(p[2] - bg[2])) > BG_DIFF else 0
    mask = mask.filter(ImageFilter.MedianFilter(3))
    return mask.resize(rgb.size, Image.NEAREST)


def object_rect(img) -> tuple[int, int, int, int]:
    """Rechteck (links, oben, rechts, unten) des Objekts im Bild, in Pixeln; im Zweifel das ganze Bild."""
    rgb = img.convert("RGB")
    mask = _mask_from_alpha(img) if img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info else None
    if mask is None:
        mask = _mask_from_background(rgb)
    box = mask.getbbox()
    whole = (0, 0, img.width, img.height)
    if box is None:
        return whole
    area = (box[2] - box[0]) * (box[3] - box[1]) / (img.width * img.height)
    return box if MIN_AREA <= area <= MAX_AREA else whole


def object_mask(img, rect: tuple[int, int, int, int]):
    """Maske des Objekts (Modus L) im zugeschnittenen Ausschnitt."""
    rgb = img.convert("RGB")
    mask = _mask_from_alpha(img) if img.mode in ("RGBA", "LA", "PA") or "transparency" in img.info else None
    if mask is None:
        mask = _mask_from_background(rgb)
    return mask.crop(rect)


# ---------- Hintergrund ausfüllen ----------

def bleed(rgb, mask):
    """Farbe des Objekts über den Rand hinaus fortsetzen (Push-Pull): Hintergrundpixel bekommen die Farbe des nächsten Objekts."""
    from PIL import Image, ImageMath

    if mask.getbbox() is None:
        return rgb
    levels: list[tuple] = []                              # je Stufe: (Farbe×Maske je Kanal, Maske) als F-Bilder
    chans = [c.convert("F") for c in rgb.split()]
    m = mask.point(lambda a: 255 if a > 127 else 0).convert("F").point(lambda a: a / 255.0)
    cur_c = [ImageMath.lambda_eval(lambda d: d["c"] * d["m"], c=c, m=m) for c in chans]
    cur_m = m
    while True:
        levels.append((cur_c, cur_m))
        w, h = cur_m.size
        if w <= 1 and h <= 1:
            break
        size = (max(1, w // 2), max(1, h // 2))
        cur_c = [c.resize(size, Image.BOX) for c in cur_c]
        cur_m = cur_m.resize(size, Image.BOX)
    # Von der gröbsten Stufe aus füllen: dort, wo eine Stufe selbst keine Maske hat, kommt der Wert von der gröberen.
    filled = None
    for cs, ms in reversed(levels):
        avg = [ImageMath.lambda_eval(lambda d: d["c"] / (d["m"] + 1e-6), c=c, m=ms) for c in cs]
        if filled is None:
            filled = avg
            continue
        up = [f.resize(ms.size, Image.BILINEAR) for f in filled]
        has = ms.point(lambda a: a * 1e6).convert("L")                  # linear, F → L schneidet bei 255 ab: >0 wird 255
        filled = [Image.composite(a, u, has) for a, u in zip(avg, up)]
    out = [f.convert("L") for f in filled]                          # F → L schneidet auf 0..255 ab
    base = Image.merge("RGB", out)
    solid = mask.point(lambda a: 255 if a > 127 else 0)
    return Image.composite(rgb, base, solid)                  # Objektpixel bleiben, wie sie sind


def build_texture(image_bytes: bytes) -> tuple[bytes, tuple[int, int], tuple[int, int, int, int]]:
    """(JPEG-Bytes, (Breite, Höhe), Objekt-Rechteck im Original) aus dem Eingabebild."""
    from PIL import Image

    try:
        img = Image.open(io.BytesIO(image_bytes))
        img.load()
    except Exception:                                      # noqa: BLE001 – kaputt, unbekannt
        raise _bad("Eingabebild für die Farbe nicht lesbar") from None
    if img.mode not in ("RGB", "RGBA", "L", "LA", "P", "PA"):
        img = img.convert("RGBA")
    rect = object_rect(img)
    mask = object_mask(img, rect)
    rgb = img.convert("RGBA")
    flat = Image.new("RGB", rgb.size, (128, 128, 128))
    flat.paste(rgb, mask=rgb.getchannel("A"))
    tex = flat.crop(rect)
    longest = max(tex.size)
    if longest > MAX_TEXTURE_PX:
        factor = MAX_TEXTURE_PX / longest
        size = (max(1, round(tex.width * factor)), max(1, round(tex.height * factor)))
        tex = tex.resize(size, Image.LANCZOS)
        mask = mask.resize(size, Image.BILINEAR)
    tex = bleed(tex, mask)
    out = io.BytesIO()
    tex.save(out, "JPEG", quality=JPEG_QUALITY, optimize=True)
    return out.getvalue(), tex.size, rect


# ---------- UV auf das Roh-Mesh schreiben ----------

def _identity_scene(doc: dict) -> bool:
    for node in doc.get("nodes", []):
        if any(k in node for k in ("matrix", "rotation", "scale", "translation")):
            if "matrix" in node:
                return False
            if node.get("translation", [0, 0, 0]) != [0, 0, 0] or node.get("rotation", [0, 0, 0, 1]) != [0, 0, 0, 1] \
                    or node.get("scale", [1, 1, 1]) != [1, 1, 1]:
                return False
    return True


def _positions(doc: dict, binary: bytes, accessor_index: int) -> list[float] | None:
    """Alle Positionen (x, y, z, x, y, z, …) eines unkomprimierten Float-Zugriffs oder None, wenn der Aufbau nicht verstanden wird."""
    accessors, views = doc.get("accessors", []), doc.get("bufferViews", [])
    if not isinstance(accessor_index, int) or not 0 <= accessor_index < len(accessors):
        return None
    acc = accessors[accessor_index]
    if acc.get("componentType") != _FLOAT or acc.get("type") != _VEC3 or acc.get("normalized") or "sparse" in acc:
        return None
    view_index, count = acc.get("bufferView"), acc.get("count")
    if not isinstance(view_index, int) or not 0 <= view_index < len(views) or not isinstance(count, int) or count < 1:
        return None
    view = views[view_index]
    if view.get("buffer", 0) != 0 or "extensions" in view:
        return None
    stride = view.get("byteStride") or 12
    start = int(view.get("byteOffset", 0)) + int(acc.get("byteOffset", 0))
    if stride < 12 or start < 0 or start + (count - 1) * stride + 12 > len(binary) or count * 3 * 4 > _ARRAY_MAX_BYTES:
        return None
    if stride == 12:
        return list(struct.unpack_from(f"<{count * 3}f", binary, start))
    out: list[float] = []
    for i in range(count):
        out.extend(struct.unpack_from("<3f", binary, start + i * stride))
    return out


def _pad(data: bytes) -> bytes:
    return data + b"\x00" * (-len(data) % 4)


def apply(doc: dict, binary: bytes | None, image_bytes: bytes) -> tuple[bytes, dict]:
    """Roh-Mesh (`doc`, `binary`) um UV, Textur und Material erweitern. Gibt (neuer BIN-Teil, Angaben) zurück.

    `doc` wird verändert. Angaben: `{"textured": True, "texture_px": [b, h], "texture_bytes": n, "uv_box": …}` oder
    `{"textured": False, "reason": "…"}` (dann bleibt `doc` unverändert und der BIN-Teil derselbe).
    """
    def skip(reason: str) -> tuple[bytes, dict]:
        return (binary or b""), {"textured": False, "reason": reason}

    if binary is None or len(doc.get("buffers", [])) != 1 or "uri" in doc["buffers"][0]:
        return skip("Puffer-Aufbau nicht unterstützt")
    if doc.get("extensionsUsed") or doc.get("extensionsRequired"):
        return skip("Erweiterungen im Modell")
    if not _identity_scene(doc):
        return skip("Knoten mit Transformation")
    prims = [p for m in doc.get("meshes", []) for p in m.get("primitives", []) if p.get("mode", 4) in (4, 5, 6)]
    if not prims or any("POSITION" not in p.get("attributes", {}) for p in prims):
        return skip("keine Dreiecke mit POSITION")
    if any("TEXCOORD_0" in p["attributes"] for p in prims):
        return skip("Modell hat schon UV")
    if any("targets" in p for p in prims):
        return skip("Morph-Ziele")

    cache: dict[int, list[float]] = {}
    for p in prims:
        index = p["attributes"]["POSITION"]
        if index not in cache:
            pos = _positions(doc, binary, index)
            if pos is None:
                return skip("POSITION nicht als unkomprimierte Float-Liste lesbar")
            cache[index] = pos
    xs = [v for pos in cache.values() for v in pos[0::3]]
    ys = [v for pos in cache.values() for v in pos[1::3]]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    if not (x1 - x0 > 1e-9 and y1 - y0 > 1e-9):
        return skip("Modell ohne Breite oder Höhe")
    texture, size, _rect = build_texture(image_bytes)

    new = _pad(binary)
    views, accessors = doc.setdefault("bufferViews", []), doc.setdefault("accessors", [])
    uv_accessor: dict[int, int] = {}
    for index, pos in cache.items():
        inv_w, inv_h = 1.0 / (x1 - x0), 1.0 / (y1 - y0)
        uv: list[float] = []
        for i in range(0, len(pos), 3):
            uv.append((pos[i] - x0) * inv_w)
            uv.append((y1 - pos[i + 1]) * inv_h)
        data = struct.pack(f"<{len(uv)}f", *uv)
        views.append({"buffer": 0, "byteOffset": len(new), "byteLength": len(data), "target": 34962})
        accessors.append({"bufferView": len(views) - 1, "componentType": _FLOAT, "count": len(uv) // 2, "type": _VEC2,
                          "min": [0.0, 0.0], "max": [1.0, 1.0]})
        uv_accessor[index] = len(accessors) - 1
        new += _pad(data)
    views.append({"buffer": 0, "byteOffset": len(new), "byteLength": len(texture)})
    new += _pad(texture)
    doc["images"] = [*doc.get("images", []), {"bufferView": len(views) - 1, "mimeType": "image/jpeg", "name": "farbe"}]
    doc["samplers"] = [*doc.get("samplers", []), {"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}]
    doc["textures"] = [*doc.get("textures", []), {"source": len(doc["images"]) - 1, "sampler": len(doc["samplers"]) - 1}]
    materials = doc.setdefault("materials", [])
    materials.append({"name": "farbe", "pbrMetallicRoughness": {
        "baseColorTexture": {"index": len(doc["textures"]) - 1}, "metallicFactor": 0.0, "roughnessFactor": ROUGHNESS}})
    for p in prims:
        p["attributes"]["TEXCOORD_0"] = uv_accessor[p["attributes"]["POSITION"]]
        p.setdefault("material", len(materials) - 1)
    doc["buffers"][0]["byteLength"] = len(new)
    return new, {"textured": True, "texture_px": [size[0], size[1]], "texture_bytes": len(texture),
                 "uv_box": {"x": [x0, x1], "y": [y0, y1]}}
