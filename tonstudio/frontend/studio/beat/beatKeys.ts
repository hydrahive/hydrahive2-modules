// Pfeiltasten im Raster: welches Feld als nächstes den Fokus bekommt.
import type { CellAt } from "./beatActions"

const MOVES: Record<string, readonly [step: number, row: number] | undefined> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1], Home: [-Infinity, 0], End: [Infinity, 0],
}

/** `null`: keine Taste zum Wandern. Am Rand bleibt es beim selben Feld. `rows`: Tonhöhen von oben nach unten */
export function nextCell(key: string, { step, pitch }: CellAt, rows: readonly number[], steps: number): CellAt | null {
  const move = MOVES[key]
  if (!move) return null
  const inside = (value: number, count: number) => Math.min(count - 1, Math.max(0, value))
  return { step: inside(step + move[0], steps), pitch: rows[inside(rows.indexOf(pitch) + move[1], rows.length)] }
}
