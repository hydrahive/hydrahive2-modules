// Leisten unter der Pianorolle: Anschlag, Regler, Tonhöhenrad. Reine Funktionen in der Form aus noteList.ts.
import type { Note, Pattern } from "../types"
import type { NoteEdit, NoteSet } from "./noteList"
import { cellsOf, type Stroke } from "./stroke"

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** Neuer Anschlag je Note, `undefined` lässt sie stehen. Zusatz und unveränderte Objekte bleiben. */
function eachVelocity(pattern: Pattern, chosen: NoteSet, velocityOf: (note: Note) => number | undefined): NoteEdit {
  const kept = new Set<Note>()
  let same = true
  const notes = pattern.notes.map((note) => {
    const wanted = velocityOf(note)
    const velocity = wanted === undefined || Number.isNaN(wanted) ? note[3] : clamp(Math.round(wanted), 1, 127)
    let next = note
    if (velocity !== note[3]) {
      next = [...note] as Note
      next[3] = velocity
      same = false
    }
    if (chosen.has(note)) kept.add(next)
    return next
  })
  return { notes: same ? pattern.notes : notes, chosen: kept }
}

export function setVelocity(pattern: Pattern, chosen: NoteSet, velocity: number): NoteEdit {
  return eachVelocity(pattern, chosen, (note) => (chosen.has(note) ? velocity : undefined))
}

/** Alle um denselben Betrag. Stößt eine Note an 1 oder 127, halten alle an: Die Abstände bleiben. */
export function changeVelocity(pattern: Pattern, chosen: NoteSet, amount: number): NoteEdit {
  let [low, high] = [127, 1]
  for (const note of pattern.notes) {
    if (!chosen.has(note)) continue
    low = Math.min(low, note[3])
    high = Math.max(high, note[3])
  }
  const by = clamp(Math.round(amount) || 0, 1 - low, 127 - high)
  return eachVelocity(pattern, chosen, (note) => (chosen.has(note) ? note[3] + by : undefined))
}

/**
 * Anschlag nach einer gezogenen Form. Getroffen ist, was in einem ihrer Rasterfelder beginnt, ohne Auswahl (`null`)
 * jede Note, sonst nur gewählte.
 */
export function drawVelocity(
  pattern: Pattern, chosen: NoteSet | null, stroke: Stroke, { step = 1, origin = 0 }: { step?: number; origin?: number } = {},
): NoteEdit {
  const cells = cellsOf(stroke, step, origin)
  return eachVelocity(pattern, chosen ?? new Set(), (note) =>
    (cells && (chosen === null || chosen.has(note)) ? cells.values[cells.indexOf(note[0])] : undefined))
}
