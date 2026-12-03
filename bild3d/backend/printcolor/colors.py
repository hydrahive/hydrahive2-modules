"""Farbraum (sRGB ↔ Lab, D65) und Clustering ohne numpy (fehlt im venv) für Druckfarben (S2a).

`tri_colors` liest je Dreieck eine Farbe aus der Textur (UV-Schwerpunkt, gemittelt mit den 3 Ecken), `kmeans_lab`
clustert diese Farben in Lab (k-means++, max. 30 Runden), `map_palette` bildet beliebige Farben auf die nächste
Farbe einer vorgegebenen Palette (Hex-Strings) in Lab ab. Lab ist perzeptuell gleichmäßiger als RGB – Abstände dort
entsprechen eher dem, was ein Mensch als Farbunterschied sieht.
"""
from __future__ import annotations

import math
import random

Color = tuple[float, float, float]     # sRGB 0..255
Lab = tuple[float, float, float]

_D65_XN, _D65_YN, _D65_ZN = 95.047, 100.0, 108.883


def srgb_to_lab(rgb: Color) -> Lab:
    """sRGB (0..255) → CIE Lab (D65-Weißpunkt)."""
    def lin(c: float) -> float:
        c = c / 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = lin(rgb[0]), lin(rgb[1]), lin(rgb[2])
    x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / _D65_XN * 100.0
    y = (0.2126729 * r + 0.7151522 * g + 0.0721750 * b) / _D65_YN * 100.0
    z = (0.0193339 * r + 0.1191920 * g + 0.9503041 * b) / _D65_ZN * 100.0

    def f(t: float) -> float:
        return t ** (1.0 / 3.0) if t > 0.008856 else (7.787 * t + 16.0 / 116.0)

    fx, fy, fz = f(x), f(y), f(z)
    return (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))


def lab_to_srgb(lab: Lab) -> Color:
    """CIE Lab (D65) → sRGB (0..255, geklemmt)."""
    L, a, b = lab
    fy = (L + 16.0) / 116.0
    fx = fy + a / 500.0
    fz = fy - b / 200.0

    def finv(t: float) -> float:
        return t ** 3 if t ** 3 > 0.008856 else (t - 16.0 / 116.0) / 7.787

    x, y, z = finv(fx) * _D65_XN, finv(fy) * _D65_YN, finv(fz) * _D65_ZN
    x, y, z = x / 100.0, y / 100.0, z / 100.0
    r = x * 3.2404542 - y * 1.5371385 - z * 0.4985314
    g = -x * 0.9692660 + y * 1.8760108 + z * 0.0415560
    bl = x * 0.0556434 - y * 0.2040259 + z * 1.0572252

    def unlin(c: float) -> float:
        c = max(0.0, min(1.0, c))
        c = 12.92 * c if c <= 0.0031308 else 1.055 * c ** (1.0 / 2.4) - 0.055
        return max(0.0, min(255.0, c * 255.0))

    return (unlin(r), unlin(g), unlin(bl))


def _lab_dist2(a: Lab, b: Lab) -> float:
    return (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2


def _sample_uv(image, u: float, v: float) -> Color:
    """Pixel an UV (0..1, glTF: v=0 oben = Bildzeile 0) als sRGB, mit Rand-Klemmung."""
    w, h = image.size
    x = min(w - 1, max(0, int(u * w)))
    y = min(h - 1, max(0, int(v * h)))
    px = image.getpixel((x, y))
    if isinstance(px, int):
        return (float(px), float(px), float(px))
    return (float(px[0]), float(px[1]), float(px[2]))


def tri_colors(mesh, image) -> list[Color]:
    """Je Dreieck eine sRGB-Farbe: Mittel aus UV-Schwerpunkt und den 3 Ecken (gleich gewichtet).

    Ohne Bild (kein `baseColorTexture`) wird für jedes Dreieck Grau (128, 128, 128) zurückgegeben.
    """
    if image is None:
        return [(128.0, 128.0, 128.0)] * len(mesh.triangles)
    out: list[Color] = []
    for a, b, c in mesh.triangles:
        ua, va = mesh.uv[a]
        ub, vb = mesh.uv[b]
        uc, vc = mesh.uv[c]
        cu, cv = (ua + ub + uc) / 3.0, (va + vb + vc) / 3.0
        samples = [_sample_uv(image, cu, cv), _sample_uv(image, ua, va),
                   _sample_uv(image, ub, vb), _sample_uv(image, uc, vc)]
        r = sum(s[0] for s in samples) / 4.0
        g = sum(s[1] for s in samples) / 4.0
        b_ = sum(s[2] for s in samples) / 4.0
        out.append((r, g, b_))
    return out


def kmeans_lab(colors: list[Color], k: int, *, seed: int = 1, max_iter: int = 30) -> tuple[list[int], list[Color]]:
    """k-means++ in Lab. Rückgabe: (Label je Farbe, Zentren als sRGB). Leere Cluster werden entfernt (Labels neu nummeriert).

    `k` wird auf `len(colors)` begrenzt (mehr Cluster als Punkte ergeben keinen Sinn).
    """
    n = len(colors)
    if n == 0:
        return [], []
    k = max(1, min(k, n))
    rng = random.Random(seed)
    labs = [srgb_to_lab(c) for c in colors]

    # k-means++ Initialisierung
    centers: list[Lab] = [labs[rng.randrange(n)]]
    while len(centers) < k:
        dists = [min(_lab_dist2(p, c) for c in centers) for p in labs]
        total = sum(dists)
        if total <= 0:
            centers.append(labs[rng.randrange(n)])
            continue
        pick = rng.uniform(0, total)
        acc = 0.0
        chosen = labs[-1]
        for p, d in zip(labs, dists):
            acc += d
            if acc >= pick:
                chosen = p
                break
        centers.append(chosen)

    labels = [0] * n
    for _ in range(max_iter):
        changed = False
        for i, p in enumerate(labs):
            best, best_d = 0, math.inf
            for ci, c in enumerate(centers):
                d = _lab_dist2(p, c)
                if d < best_d:
                    best, best_d = ci, d
            if labels[i] != best:
                labels[i] = best
                changed = True
        sums = [[0.0, 0.0, 0.0] for _ in centers]
        counts = [0] * len(centers)
        for i, p in enumerate(labs):
            ci = labels[i]
            sums[ci][0] += p[0]
            sums[ci][1] += p[1]
            sums[ci][2] += p[2]
            counts[ci] += 1
        for ci in range(len(centers)):
            if counts[ci] > 0:
                centers[ci] = (sums[ci][0] / counts[ci], sums[ci][1] / counts[ci], sums[ci][2] / counts[ci])
        if not changed:
            break

    used = sorted(set(labels))
    remap = {old: new for new, old in enumerate(used)}
    out_labels = [remap[lbl] for lbl in labels]
    out_centers = [lab_to_srgb(centers[old]) for old in used]
    return out_labels, out_centers


def map_palette(colors: list[Color], palette_hex: list[str]) -> list[int]:
    """Je Farbe den Index der nächsten Palettenfarbe (Lab-Abstand) zurückgeben."""
    if not palette_hex:
        return [0] * len(colors)
    palette_lab = [srgb_to_lab(_hex_to_rgb(h)) for h in palette_hex]
    out = []
    for c in colors:
        lab = srgb_to_lab(c)
        best, best_d = 0, math.inf
        for pi, pl in enumerate(palette_lab):
            d = _lab_dist2(lab, pl)
            if d < best_d:
                best, best_d = pi, d
        out.append(best)
    return out


def _hex_to_rgb(hex_str: str) -> Color:
    h = hex_str.lstrip("#")
    return (float(int(h[0:2], 16)), float(int(h[2:4], 16)), float(int(h[4:6], 16)))
