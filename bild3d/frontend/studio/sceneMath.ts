/** Reine Rechenhilfen der Studio-Szene (ohne three.js, einzeln testbar).
 *
 *  Koordinaten wie in three.js: Y zeigt nach oben, das Druckbett liegt in der X/Z-Ebene, Einheit Millimeter.
 *  Bambu Lab H3C: Bauraum 330 × 320 × 325 mm (Recherche r1-bambu, Zieldokument bild3d-studio.md 3.1). */

export const H3C = { x: 330, z: 320, height: 325 } as const

export type Vec3 = [number, number, number]

/** Linien des Druckbetts als flache Liste [x1,y1,z1, x2,y2,z2, …]: Rahmen + Raster alle `step` mm. Mitte = Ursprung. */
export function bedLines(step = 10, bed: { x: number; z: number } = H3C): { grid: number[]; frame: number[] } {
  const hx = bed.x / 2
  const hz = bed.z / 2
  const grid: number[] = []
  for (let x = -hx + step; x < hx - 1e-6; x += step) grid.push(x, 0, -hz, x, 0, hz)
  for (let z = -hz + step; z < hz - 1e-6; z += step) grid.push(-hx, 0, z, hx, 0, z)
  const frame = [-hx, 0, -hz, hx, 0, -hz, hx, 0, -hz, hx, 0, hz, hx, 0, hz, -hx, 0, hz, -hx, 0, hz, -hx, 0, -hz]
  return { grid, frame }
}

/** Kamerasichten wie PrusaSlicer (Tasten 0–6): 0 schräg, 1 oben, 2 unten, 3 vorn, 4 hinten, 5 links, 6 rechts. */
export const VIEW_KEYS = ["0", "1", "2", "3", "4", "5", "6"] as const
export type ViewKey = (typeof VIEW_KEYS)[number]

const VIEW_DIR: Record<ViewKey, Vec3> = {
  "0": [0.6, 0.55, 0.8], "1": [0, 1, 0.0001], "2": [0, -1, 0.0001], "3": [0, 0, 1], "4": [0, 0, -1],
  "5": [-1, 0, 0], "6": [1, 0, 0],
}

/** Kameraposition für eine Sicht: Blick auf `target`, Abstand so, dass eine Kugel mit `radius` ins Bild passt. */
export function viewPosition(view: ViewKey, target: Vec3, radius: number, fovDeg = 35): Vec3 {
  const d = VIEW_DIR[view]
  const len = Math.hypot(d[0], d[1], d[2])
  const dist = (Math.max(radius, 1) / Math.sin((fovDeg * Math.PI) / 360)) * 1.1
  return [target[0] + (d[0] / len) * dist, target[1] + (d[1] / len) * dist, target[2] + (d[2] / len) * dist]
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
