// Teilt den Song in Blätter aus wenigen Takten. Die Bibliothek rechnet ein Blatt am Stück, bei 20.000 Noten stünde die Seite sonst fast
// drei Sekunden. Reine Funktionen.

/** Takte je Blatt. Feste Stufen: So verschiebt eine Note mehr nicht alle Blätter dahinter. */
const SIZES = [32, 16, 8, 4, 2] as const
/** So viele Noten und Pausen soll ein Blatt höchstens haben. Das zeichnet sich in weniger als einer Zehntelsekunde. */
const MOST = 400

/** Noten und Pausen auf dem vollsten Blatt */
function busiest(weights: readonly number[], size: number): number {
  let most = 0
  for (let from = 0; from < weights.length; from += size) most = Math.max(most, weights.slice(from, from + size).reduce((a, b) => a + b, 0))
  return most
}

/** `known`: bisherige Größe. Sie bleibt, solange kein Blatt viel zu voll wird, sonst spränge die Ansicht mitten beim Bearbeiten. */
export function pageBars(weights: readonly number[], known?: number): number {
  if (known && busiest(weights, known) <= MOST * 2) return known
  return SIZES.find((size) => busiest(weights, size) <= MOST) ?? SIZES[SIZES.length - 1]
}

export interface PageRange {
  /** Takte ab 0, `to` gehört nicht mehr dazu */
  from: number
  to: number
}
export const pageRanges = (bars: number, size: number): PageRange[] =>
  Array.from({ length: Math.ceil(bars / size) }, (_, i) => ({ from: i * size, to: Math.min(bars, (i + 1) * size) }))
