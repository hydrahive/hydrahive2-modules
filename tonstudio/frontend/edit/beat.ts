// Rechnen für den Beatcomputer: dieselben Noten wie in der Pianorolle, nur nach Schritten und Zeilen gelesen. Reine
// Funktionen in der Form von noteList.ts.
//
// Jede Note im Pattern gehört zu genau einem Feld, auch wenn sie neben dem Raster liegt: zum nächstgelegenen Schritt.
// Kein Befehl rückt eine Note ans Raster. Swing und Verschiebung zählen hier nicht, sie wirken erst beim Abspielen.
import type { Note, Pattern } from "../types"
import { EditError } from "./errors"
import { LIMITS } from "./limits"
import { addNote, eraseNotes, replaceNotes, TOP_PITCH } from "./noteEdits"
import type { NoteEdit } from "./noteList"
import { clamp, whole } from "./parts"

const nothing = (pattern: Pattern): NoteEdit => ({ notes: pattern.notes, chosen: new Set() })
const isPitch = (pitch: number) => Number.isInteger(pitch) && pitch >= 0 && pitch <= TOP_PITCH
const isStep = (pattern: Pattern, step: number) => Number.isInteger(step) && step >= 0 && step < pattern.grid.steps

/** Dauer eines Schritts in Ticks, bei Triolen und ungeraden Takten eventuell gebrochen */
export const stepTicks = (pattern: Pattern): number => pattern.length / pattern.grid.steps

/** Anfang eines Schritts. Gerundet wird erst die Stelle, sonst liefe das Raster davon. `steps` selbst ist das Ende. */
export const stepTick = (pattern: Pattern, step: number): number => Math.round((step * pattern.length) / pattern.grid.steps)

/**
 * Nächstgelegener Schritt, genau in der Mitte der spätere (wie beim Quantisieren). Kurz vor dem Pattern-Ende bleibt es
 * der letzte: Dort liegt die Note. Außerhalb des Patterns −1, dort klingt nichts.
 */
export function stepOf(pattern: Pattern, tick: number): number {
  if (!(tick >= 0 && tick < pattern.length)) return -1
  const near = Math.floor(tick / stepTicks(pattern))
  let best = Math.max(0, near - 1)
  for (let step = best + 1; step <= near + 1; step++) {
    if (Math.abs(stepTick(pattern, step) - tick) <= Math.abs(stepTick(pattern, best) - tick)) best = step
  }
  return Math.min(best, pattern.grid.steps - 1)
}

/** Alle Noten eines Feldes, auch die neben dem Raster */
export const cellNotes = (pattern: Pattern, step: number, pitch: number): Note[] =>
  (isStep(pattern, step) ? pattern.notes.filter((n) => n[2] === pitch && stepOf(pattern, n[0]) === step) : [])

/**
 * Schaltet ein Feld ein oder ändert seinen Anschlag. Liegt dort schon etwas, bleibt es an seiner Stelle: Die lauteste
 * Note bekommt den Anschlag, die übrigen (Vorschläge) behalten ihr Verhältnis dazu. Eine neue Note dauert einen Schritt.
 */
export function setStep(pattern: Pattern, step: number, pitch: number, velocity: number): NoteEdit {
  if (!isStep(pattern, step) || !isPitch(pitch) || !Number.isFinite(velocity)) return nothing(pattern)
  const loud = clamp(whole(velocity), 1, 127)
  const there = cellNotes(pattern, step, pitch)
  if (there.length === 0) {
    if (pattern.notes.length >= LIMITS.notes) throw new EditError("notes", LIMITS.notes)
    const tick = stepTick(pattern, step)
    return addNote(pattern, [tick, Math.max(1, stepTick(pattern, step + 1) - tick), pitch, loud])
  }
  const top = there.reduce((most, n) => Math.max(most, n[3]), 1)
  return replaceNotes(pattern, new Set(there), (n) => withVelocity(n, (n[3] * loud) / top))
}

/** Leert ein Feld, auch von Noten neben dem Raster: Gelöscht wird, was dort zu sehen ist. */
export const clearStep = (pattern: Pattern, step: number, pitch: number): NoteEdit =>
  eraseNotes(pattern, new Set(cellNotes(pattern, step, pitch)))

/** Dieselbe Note mit anderem Anschlag. Der Zusatz bleibt, ohne Unterschied auch das Objekt. */
function withVelocity(note: Note, velocity: number): Note {
  const next = clamp(whole(velocity), 1, 127)
  if (next === note[3]) return note
  const copy: Note = [...note]
  copy[3] = next
  return copy
}
