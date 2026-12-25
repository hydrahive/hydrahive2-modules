// Papier und Aufteilung in Seiten. Eine Zeile der Partitur bleibt immer ganz. Reine Funktionen.
export interface Paper {
  /** Millimeter */
  width: number
  height: number
}
export const PAPERS = { a4: { width: 210, height: 297 }, a4_wide: { width: 297, height: 210 }, letter: { width: 215.9, height: 279.4 } } as const satisfies Record<string, Paper>
export type PaperName = keyof typeof PAPERS

/** CSS-Pixel je Millimeter */
export const PX = 96 / 25.4
/** Millimeter: Rand ringsum, Platz für die Seitenzahl und für Titel und Spurname auf Seite 1 */
export const MARGIN = 13, FOOT = 7, HEAD = 20
/** Abstand zweier Zeilen in Pixeln */
export const GAP = 14

/** Platz für die Noten in Pixeln */
export const roomOf = ({ width, height }: Paper): { width: number; first: number; rest: number } => {
  const rest = Math.floor((height - 2 * MARGIN - FOOT) * PX)
  return { width: Math.floor((width - 2 * MARGIN) * PX), first: rest - Math.ceil(HEAD * PX), rest }
}

/** Verteilt Zeilen der Reihe nach: je Seite ihre Nummern. Eine zu hohe Zeile bekommt eine Seite für sich, der Aufrufer verkleinert sie. */
export function paginate(heights: readonly number[], first: number, rest: number): number[][] {
  const pages: number[][] = [[]]
  let used = 0
  heights.forEach((height, i) => {
    const page = pages[pages.length - 1], room = pages.length === 1 ? first : rest
    if (page.length > 0 && used + GAP + height > room) {
      pages.push([i])
      used = height
    } else {
      used += (page.length > 0 ? GAP : 0) + height
      page.push(i)
    }
  })
  return pages
}

/** Kleiner als auf diesen Anteil werden Noten nicht, nur um Papier zu sparen. */
const TIGHTEST = 0.72
/** Passen zwei Zeilen dieser Höhe knapp nicht untereinander: Faktor, mit dem sie es tun, sonst 1. Spätere Zeilen sind oft etwas höher. */
export function tighten(height: number, room: number): number {
  const factor = (room - GAP) / (2 * height)
  return factor < 1 && factor * 0.92 >= TIGHTEST ? factor * 0.92 : 1
}

/** So viele Noten und Pausen zeichnen wir am Stück, dazwischen kommt die Seite an die Reihe. */
const MOST = 400
/** Takte ab `from`, die zusammen gezeichnet werden. `grow` verdoppelt, wenn nur eine Zeile herauskam. */
export function blockEnd(weights: readonly number[], from: number, grow = 1): number {
  let to = from, sum = 0
  while (to < weights.length && (to - from < 2 * grow || sum + weights[to] <= MOST * grow) && to - from < 32 * grow) sum += weights[to++]
  return to
}
