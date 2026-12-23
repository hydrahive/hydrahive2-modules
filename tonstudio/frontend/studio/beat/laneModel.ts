// Leiste unter dem Raster: eine Größe je Schritt für die gewählte Zeile. Reine Funktionen.
import { cellNotes, setExtra, setStep, stepOf, stepTicks } from "../../edit/beat"
import type { Note, Pattern } from "../../types"
import { VELOCITY } from "../piano/roll"

export const LANE_KINDS = ["velocity", "chance", "roll", "shift"] as const
export type LaneKind = (typeof LANE_KINDS)[number]
/** Wert nach Doppelklick */
export const LANE_DEFAULT: Record<LaneKind, number> = { velocity: VELOCITY, chance: 1, roll: 1, shift: 0 }
const MAX_ROLL = 8
/** So nah an der Mitte rastet die Verschiebung auf 0 ein (Anteil der Höhe). */
const CATCH = 0.05

/** Weiter als einen halben Schritt schiebt die Leiste nicht, sonst läge die Note näher am nächsten Schritt. */
export const maxShift = (pattern: Pattern): number => Math.floor(stepTicks(pattern) / 2)

const valueOf = ([, , , velocity, extra]: Note, kind: LaneKind): number =>
  ({ velocity, chance: extra?.p ?? 1, roll: extra?.r ?? 1, shift: extra?.s ?? 0 })[kind]

/** Wert je Schritt, `null` ohne Note. Bei mehreren Noten in einem Feld zählt die lauteste, wie im Raster. */
export function laneValues(pattern: Pattern, pitch: number, kind: LaneKind): (number | null)[] {
  const loudest: (Note | undefined)[] = Array.from({ length: pattern.grid.steps })
  for (const note of pattern.notes) {
    if (note[2] !== pitch) continue
    const step = stepOf(pattern, note[0])
    if (step >= 0 && (loudest[step]?.[3] ?? 0) < note[3]) loudest[step] = note
  }
  return loudest.map((note) => (note ? valueOf(note, kind) : null))
}

/** Höhe in der Leiste (0 unten bis 1 oben) und zurück */
export function toHeight(pattern: Pattern, kind: LaneKind, value: number): number {
  const half = maxShift(pattern)
  const height = { velocity: (value - 1) / 126, chance: value, roll: (value - 1) / (MAX_ROLL - 1), shift: half > 0 ? (value / half + 1) / 2 : 0.5 }[kind]
  return Math.min(1, Math.max(0, height))
}
export function fromHeight(pattern: Pattern, kind: LaneKind, height: number): number {
  const at = Math.min(1, Math.max(0, height))
  if (kind === "velocity") return 1 + Math.round(at * 126)
  if (kind === "chance") return Math.round(at * 100) / 100
  if (kind === "roll") return 1 + Math.round(at * (MAX_ROLL - 1))
  // `|| 0`: aus −0 wird 0
  return Math.abs(at - 0.5) < CATCH ? 0 : Math.round((at * 2 - 1) * maxShift(pattern)) || 0
}

/** Prozent zur Anzeige. 100 steht nur da, wenn die Note immer klingt, 0 nur, wenn nie. */
export const percentOf = (chance: number): number =>
  (chance >= 1 ? 100 : chance <= 0 ? 0 : Math.min(99, Math.max(1, Math.round(chance * 100))))

/** Kurzer Text, in beiden Sprachen gleich */
export function shownValue(kind: LaneKind, value: number): string {
  if (kind === "chance") return `${percentOf(value)} %`
  if (kind === "roll") return `${value}×`
  if (kind === "shift") return `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value)} Ticks`
  return `${value}`
}

/** Setzt den Wert für alle Noten der genannten Felder. Leere Felder bleiben leer. */
export function withLane(pattern: Pattern, pitch: number, kind: LaneKind, values: ReadonlyMap<number, number>): Pattern["notes"] {
  let next = pattern
  for (const [step, value] of values) {
    const there = cellNotes(next, step, pitch)
    if (there.length === 0) continue
    const { notes } = kind === "velocity" ? setStep(next, step, pitch, value)
      : setExtra(next, new Set(there), kind === "chance" ? { p: value } : kind === "roll" ? { r: value } : { s: value })
    next = { ...next, notes: notes as Pattern["notes"] }
  }
  return next.notes
}
