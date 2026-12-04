"""Vorschaubilder für die Bildauswahl der Seite (`GET .../images/thumb?path=…`).

Sicherheit wie beim Lesen eines Eingabebilds:
- Pfad nur über `paths.resolve_inside` (kein `..`, kein Symlink, normale Datei im Workspace), Endung PNG/JPEG/WebP.
- Datei höchstens `images.MAX_BYTES` groß; Pillow mit `MAX_IMAGE_PIXELS` gegen Dekompressionsbomben, Seiten wie bei
  Eingabebildern höchstens `images.MAX_SIDE`.
- Ausgegeben wird immer ein neu kodiertes, kleines JPEG (nie die Originaldatei) – keine Metadaten, kein EXIF.
Die Vorschau wird nicht gespeichert; Browser-Cache über `Cache-Control` + ETag aus Größe/Änderungszeit.
"""
from __future__ import annotations

import io
from pathlib import Path

from . import paths
from .errors import Bild3dError
from .image_list import ALLOWED_EXT
from .images import MAX_BYTES, MAX_SIDE

THUMB_PX = 192          # längste Seite der Vorschau
JPEG_QUALITY = 78


def _bad(detail: str) -> Bild3dError:
    return Bild3dError("bild3d_bad_image", detail)


def thumbnail(workspace: Path, rel: str, *, size: int = THUMB_PX) -> tuple[bytes, str]:
    """(JPEG-Bytes, ETag) der Vorschau von `rel` im Workspace."""
    path = paths.resolve_inside(workspace, rel)
    if path.suffix.lower() not in ALLOWED_EXT:
        raise _bad("nur PNG, JPEG oder WebP")
    st = path.stat()
    if st.st_size > MAX_BYTES:
        raise _bad("Datei zu groß für eine Vorschau")
    from PIL import Image, ImageOps

    old_limit = Image.MAX_IMAGE_PIXELS
    Image.MAX_IMAGE_PIXELS = MAX_SIDE * MAX_SIDE
    try:
        with Image.open(path) as img:
            if img.width > MAX_SIDE or img.height > MAX_SIDE:
                raise _bad("Bild zu groß")
            img.draft("RGB", (size * 2, size * 2))          # JPEG: schon beim Dekodieren verkleinern
            img = ImageOps.exif_transpose(img)
            img.thumbnail((size, size))
            if img.mode in ("RGBA", "LA", "P"):
                rgba = img.convert("RGBA")
                bg = Image.new("RGB", rgba.size, (32, 36, 44))  # Transparenz auf dunklem Grund (passt zur Seite)
                bg.paste(rgba, mask=rgba.getchannel("A"))
                img = bg
            elif img.mode != "RGB":
                img = img.convert("RGB")
            out = io.BytesIO()
            img.save(out, "JPEG", quality=JPEG_QUALITY, optimize=True)
    except Bild3dError:
        raise
    except Exception:                                        # kaputte Datei, Bombe, unbekanntes Format
        raise _bad("Bild kann nicht gelesen werden") from None
    finally:
        Image.MAX_IMAGE_PIXELS = old_limit
    etag = f'"{st.st_size:x}-{int(st.st_mtime_ns):x}-{size}"'
    return out.getvalue(), etag
