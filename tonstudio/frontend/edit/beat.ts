// Rechnen für den Beatcomputer: dieselben Noten wie in der Pianorolle, nur nach Schritten und Zeilen gelesen. Reine
// Funktionen in der Form von noteList.ts.
//
// Jede Note im Pattern gehört zu genau einem Feld, auch wenn sie neben dem Raster liegt: zum nächstgelegenen Schritt.
// Kein Befehl rückt eine Note ans Raster. Swing und Verschiebung zählen hier nicht, sie wirken erst beim Abspielen.
import type { GridRow, Note, NoteExtra, Pattern } from "../types"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"
import { addNote, eraseNotes, replaceNotes, TOP_PITCH } from "./noteEdits"
import type { NoteEdit, NoteSet } from "./noteList"
import { clamp, whole } from "./parts"

/** So viele Schritte bietet der Beatcomputer an. Das Format erlaubt mehr, solche Patterns bleiben, wie sie sind. */
export const MIN_STEPS = 8
export const MAX_STEPS = 64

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

/**
 * Setzt Wahrscheinlichkeit `p`, Wirbel `r` und Verschiebung `s` der genannten Noten. Was nicht angegeben ist, bleibt.
 * Standardwerte (1, 1, 0) fallen weg, ein leerer Zusatz verschwindet ganz.
 */
export function setExtra(pattern: Pattern, notes: NoteSet, extra: NoteExtra): NoteEdit {
  return replaceNotes(pattern, notes, (note) => {
    const old = note[4] ?? {}
    const p = clamp(finite(extra.p) ?? old.p ?? 1, 0, 1)
    const r = clamp(whole(finite(extra.r) ?? old.r ?? 1), 1, 8)
    const s = clamp(whole(finite(extra.s) ?? old.s ?? 0), -MAX_TICK, MAX_TICK)
    if (p === (old.p ?? 1) && r === (old.r ?? 1) && s === (old.s ?? 0)) return note
    const next: NoteExtra = { ...(p !== 1 && { p }), ...(r !== 1 && { r }), ...(s !== 0 && { s }) }
    const [tick, duration, pitch, velocity] = note
    return Object.keys(next).length > 0 ? [tick, duration, pitch, velocity, next] : [tick, duration, pitch, velocity]
  })
}
const finite = (value: number | null | undefined) => (Number.isFinite(value) ? value as number : undefined)

export interface RowChange {
  mute?: boolean
  solo?: boolean
  /** `null`: Es gilt wieder der Swing des Rasters. 0 heißt dagegen gerade, auch wenn das Raster swingt. */
  swing?: number | null
}

/**
 * Stellt eine Zeile ein. Was nicht angegeben ist, bleibt. Was nichts sagt, fällt weg, auch die leere Zeile und das leere
 * `rows`: So bleibt ein Song nach Hin und Zurück derselbe.
 */
export function setRow(pattern: Pattern, pitch: number, change: RowChange): Pattern {
  if (!isPitch(pitch)) return pattern
  const { rows = {}, ...grid } = pattern.grid
  const old: GridRow = rows[pitch] ?? {}
  const mute = change.mute ?? old.mute ?? false
  const solo = change.solo ?? old.solo ?? false
  const own = change.swing === null ? undefined : finite(change.swing) ?? old.swing
  const swing = own === undefined ? undefined : clamp(own, 0, 1)
  if (mute === (old.mute ?? false) && solo === (old.solo ?? false) && swing === old.swing) return pattern
  const { [String(pitch)]: _old, ...others } = rows
  const row: GridRow = { ...(mute && { mute }), ...(solo && { solo }), ...(swing !== undefined && { swing }) }
  const next = Object.keys(row).length > 0 ? { ...others, [pitch]: row } : others
  return { ...pattern, grid: Object.keys(next).length > 0 ? { ...grid, rows: next } : grid }
}

/**
 * Ändert Schrittzahl, Swing und Länge. Die Noten bleiben liegen, auch hinter einem kürzeren Ende: Dort klingen sie
 * nicht, sind aber wieder da, sobald das Pattern länger wird. Ein Schritt dauert immer mindestens einen Tick.
 */
export function setGrid(pattern: Pattern, change: { steps?: number; swing?: number; length?: number }): Pattern {
  const { grid } = pattern
  const wanted = finite(change.steps)
  const steps = wanted === undefined || wanted === grid.steps ? grid.steps : clamp(whole(wanted), MIN_STEPS, MAX_STEPS)
  const swing = clamp(finite(change.swing) ?? grid.swing, 0, 1)
  const long = whole(finite(change.length) ?? pattern.length)
  if (long > MAX_TICK) throw new EditError("ticks", MAX_TICK)
  const length = long === pattern.length && steps === grid.steps ? long : Math.max(long, steps)
  if (steps === grid.steps && swing === grid.swing && length === pattern.length) return pattern
  return { ...pattern, length, grid: { ...grid, steps, swing } }
}
