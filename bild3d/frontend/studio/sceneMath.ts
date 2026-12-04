/** Reine Rechenhilfen der Studio-Szene (ohne three.js, einzeln testbar).
 *
 *  Koordinaten wie in three.js: Y zeigt nach oben, das Druckbett liegt in der X/Z-Ebene, Einheit Millimeter.
 *  Bambu Lab H3C: Bauraum 330 × 320 × 325 mm (Recherche r1-bambu, Zieldokument bild3d-studio.md 3.1).
 *  Vorbilder (Quelltext, _work/g1b-recherche/BEFUNDE.md): Bambu Studio rahmt das Bett (`zoom_to_bed`), Raster alle 10 mm
 *  mit jeder 5. Linie kräftiger (`PartPlate::calc_gridlines`); Kiri:Moto zeichnet den Bauraum als Drahtquader. */

export const H3C = { x: 330, z: 320, height: 325 } as const

export type Vec3 = [number, number, number]

/** Linien des Druckbetts als flache Listen [x1,y1,z1, x2,y2,z2, …]. Mitte = Ursprung.
 *  `minor` alle `step` mm, `major` jede `majorEvery`-te Linie (ab der Mitte gezählt, damit die Mittelachsen kräftig sind). */
export function bedLines(step = 10, majorEvery = 5, bed: { x: number; z: number } = H3C):
  { minor: number[]; major: number[]; frame: number[] } {
  const hx = bed.x / 2
  const hz = bed.z / 2
  const minor: number[] = []
  const major: number[] = []
  const isMajor = (v: number) => Math.abs(Math.round(v / step)) % majorEvery === 0
  for (let x = 0; x < hx - 1e-6; x += step) {
    for (const xv of x === 0 ? [0] : [x, -x]) (isMajor(xv) ? major : minor).push(xv, 0, -hz, xv, 0, hz)
  }
  for (let z = 0; z < hz - 1e-6; z += step) {
    for (const zv of z === 0 ? [0] : [z, -z]) (isMajor(zv) ? major : minor).push(-hx, 0, zv, hx, 0, zv)
  }
  const frame = [-hx, 0, -hz, hx, 0, -hz, hx, 0, -hz, hx, 0, hz, hx, 0, hz, -hx, 0, hz, -hx, 0, hz, -hx, 0, -hz]
  return { minor, major, frame }
}

/** Bauraum als Drahtquader (vier Pfeiler + Deckel), wie Kiri:Moto `setPlatformSize`. */
export function volumeLines(bed: { x: number; z: number; height: number } = H3C): number[] {
  const hx = bed.x / 2
  const hz = bed.z / 2
  const h = bed.height
  const c: [number, number][] = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]]
  const out: number[] = []
  for (const [x, z] of c) out.push(x, 0, z, x, h, z)
  for (let i = 0; i < 4; i++) {
    const [x1, z1] = c[i]
    const [x2, z2] = c[(i + 1) % 4]
    out.push(x1, h, z1, x2, h, z2)
  }
  return out
}

/** Kamerasichten wie PrusaSlicer (Tasten 0–6): 0 schräg, 1 oben, 2 unten, 3 vorn, 4 hinten, 5 links, 6 rechts. */
export const VIEW_KEYS = ["0", "1", "2", "3", "4", "5", "6"] as const
export type ViewKey = (typeof VIEW_KEYS)[number]

const VIEW_DIR: Record<ViewKey, Vec3> = {
  "0": [0.55, 0.6, 0.85], "1": [0, 1, 0.0001], "2": [0, -1, 0.0001], "3": [0, 0.08, 1], "4": [0, 0.08, -1],
  "5": [-1, 0.08, 0], "6": [1, 0.08, 0],
}

/** Kameraposition für eine Sicht: Blick auf `target`, Abstand so, dass eine Kugel mit `radius` ins Bild passt. */
export function viewPosition(view: ViewKey, target: Vec3, radius: number, fovDeg = 35): Vec3 {
  const d = VIEW_DIR[view]
  const len = Math.hypot(d[0], d[1], d[2])
  const dist = (Math.max(radius, 1) / Math.sin((fovDeg * Math.PI) / 360)) * 1.05
  return [target[0] + (d[0] / len) * dist, target[1] + (d[1] / len) * dist, target[2] + (d[2] / len) * dist]
}

/** Was die Kamera rahmt: „bed“ = ganze Bettfläche (Standard, wie Bambu `zoom_to_bed`), „model“ = nur das Modell.
 *  Gibt Zielpunkt und Radius zurück. */
export function frameFor(mode: "bed" | "model", modelSize: Vec3 | null): { target: Vec3; radius: number } {
  if (mode === "model" && modelSize) {
    const [x, y, z] = modelSize
    return { target: [0, y / 2, 0], radius: Math.max(Math.hypot(x, y, z) / 2, 15) }
  }
  // Bett + Bauraum: Mittelpunkt auf halber Bauraumhöhe, Radius = halbe Raumdiagonale (Deckel bleibt im Bild).
  const h = H3C.height
  return { target: [0, h * 0.35, 0], radius: Math.hypot(H3C.x, H3C.z, h) / 2 * 1.0 }
}

/** Maßstab für ein Modell: Ist `targetHeightMm` gesetzt, wird auf diese Höhe skaliert, sonst echte Größe
 *  (`unitToMm`: GLB in Metern → 1000, STL schon in mm → 1). */
export function modelScale(heightInUnits: number, unitToMm: number, targetHeightMm?: number | null): number {
  if (!Number.isFinite(heightInUnits) || heightInUnits <= 0) return unitToMm
  if (targetHeightMm && targetHeightMm > 0) return targetHeightMm / heightInUnits
  return unitToMm
}

/** Passt ein Modell (Maße in mm, X/Y/Z mit Y oben) aufs H3C-Bett? Drehung um die Hochachse wird mit geprüft. */
export function fitsH3C(size: Vec3): boolean {
  const [w, h, d] = size
  if (h > H3C.height) return false
  return (w <= H3C.x && d <= H3C.z) || (d <= H3C.x && w <= H3C.z)
}

/** Maße für die Anzeige: Breite × Tiefe × Höhe in mm, eine Nachkommastelle. */
export function fmtSize(size: Vec3 | null | undefined): string {
  if (!size) return "–"
  const f = (n: number) => (Math.round(n * 10) / 10).toLocaleString("de-DE")
  return `${f(size[0])} × ${f(size[2])} × ${f(size[1])} mm`
}

/** Länge lesbar: ab 1 m in Metern, ab 10 cm in Zentimetern, sonst Millimeter (deutsche Zahlen). */
export function fmtLength(mm: number): string {
  if (!Number.isFinite(mm)) return "–"
  const de = (n: number, d: number) => n.toLocaleString("de-DE", { maximumFractionDigits: d })
  if (mm >= 1000) return `${de(mm / 1000, 2)} m`
  if (mm >= 100) return `${de(mm / 10, 1)} cm`
  return `${de(mm, 1)} mm`
}
