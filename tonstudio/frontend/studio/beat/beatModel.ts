// Was der Beatcomputer von einem Block zeigt: Zeilen, Felder, Taktstriche und passende Schrittzahlen. Reine Funktionen.
import { PPQ } from "../../core/time"
import { MAX_STEPS, MIN_STEPS, stepOf, stepTick, stepTicks } from "../../edit/beat"
import type { Pattern } from "../../types"
import type { Roll } from "../piano/roll"
import { barBeat, gridLines, type BarStretch } from "../timeline/grid"
import { FIRST_DRUM, LAST_DRUM } from "./drumNames"
import { percentOf } from "./laneModel"

/** Bassdrum, Snare, geschlossene und offene Hi-Hat stehen bei Schlagzeug immer da, und zwar oben. */
export const BASIC_ROWS: readonly number[] = [36, 38, 42, 46]
/** Ein leerer Block eines anderen Instruments beginnt mit dem eingestrichenen c. */
const MIDDLE_C = 60

/** Tonhöhen der Zeilen von oben nach unten. `extra`: von Hand hinzugefügte und solche, die gerade leer geworden sind */
export function rowsOf({ pattern, track }: Roll, extra: readonly number[]): number[] {
  const { drums } = track.instrument
  const all = new Set(extra)
  for (const [tick, , pitch] of pattern.notes) if (tick < pattern.length) all.add(pitch)
  // Eine Zeile mit Solo bringt alle anderen zum Schweigen. Sie muss zu sehen sein, auch wenn sie leer ist.
  for (const [pitch, row] of Object.entries(pattern.grid.rows ?? {})) if (row.mute || row.solo || row.swing !== undefined) all.add(Number(pitch))
  // Ein eigenes Sample gehört zur Spur, auch wenn dieses Pattern es noch nicht spielt.
  for (const pitch of Object.keys(track.pads ?? {})) all.add(Number(pitch))
  if (!drums) return all.size > 0 ? [...all].sort((a, b) => b - a) : [MIDDLE_C]
  return [...BASIC_ROWS, ...[...all].filter((p) => !BASIC_ROWS.includes(p)).sort((a, b) => a - b)]
}

/** Welche Zeilen schweigen, nach derselben Regel wie beim Abspielen (`silentRows` in core/place.ts) */
export function quietRows({ grid: { rows } }: Pattern): (pitch: number) => boolean {
  const anySolo = Object.values(rows ?? {}).some((row) => row.solo)
  return (pitch) => (rows?.[pitch]?.mute ?? false) || (anySolo && !rows?.[pitch]?.solo)
}

/** Zeilen, die sich noch hinzufügen lassen */
export function moreRows(rows: readonly number[], drums: boolean): number[] {
  const all = drums ? Array.from({ length: LAST_DRUM - FIRST_DRUM + 1 }, (_, i) => FIRST_DRUM + i) : Array.from({ length: 128 }, (_, i) => 127 - i)
  return all.filter((p) => !rows.includes(p))
}

export interface Cell {
  /** Lautester Anschlag, 0 leer */
  velocity: number
  /** Die lauteste Note liegt vor (−1) oder hinter (1) dem Schritt */
  off: -1 | 0 | 1
  /** Wahrscheinlichkeit in Prozent */
  chance: number
  /** Schläge des Wirbels */
  roll: number
}

/**
 * Felder je Zeile als Text, ein Eintrag je Schritt: „100“, „90<“ liegt davor, „90>“ dahinter, leer ohne Note. Dahinter nur,
 * was vom Üblichen abweicht: „p50“ Wahrscheinlichkeit, „r3“ Wirbel. Ein Text, damit React nur Zeilen neu zeichnet, in
 * denen sich etwas geändert hat.
 */
export function rowCells(pattern: Pattern): Map<number, string> {
  const rows = new Map<number, Cell[]>()
  for (const [tick, , pitch, velocity, extra] of pattern.notes) {
    const step = stepOf(pattern, tick)
    if (step < 0) continue
    let row = rows.get(pitch)
    if (!row) rows.set(pitch, row = [])
    if ((row[step]?.velocity ?? 0) >= velocity) continue
    row[step] = { velocity, off: Math.sign(tick - stepTick(pattern, step)) as Cell["off"], chance: percentOf(extra?.p ?? 1), roll: extra?.r ?? 1 }
  }
  const text = (cell?: Cell) => (cell
    ? `${cell.velocity}${cell.off < 0 ? "<" : cell.off > 0 ? ">" : ""}${cell.chance < 100 ? `p${cell.chance}` : ""}${cell.roll > 1 ? `r${cell.roll}` : ""}` : "")
  return new Map([...rows].map(([pitch, row]) => [pitch, Array.from({ length: pattern.grid.steps }, (_, i) => text(row[i])).join()]))
}
const CELL = /^(\d+)([<>]?)(?:p(\d+))?(?:r(\d+))?$/
export const readCells = (text: string, steps: number): Cell[] => {
  const parts = text.split(",")
  return Array.from({ length: steps }, (_, i) => {
    const [, velocity, off, chance, roll] = CELL.exec(parts[i] ?? "") ?? []
    return { velocity: Number(velocity ?? 0), off: off === "<" ? -1 : off === ">" ? 1 : 0, chance: Number(chance ?? 100), roll: Number(roll ?? 1) }
  })
}

export interface Mark {
  /** „bar“ an einem Taktstrich, „beat“ an einem Schlag */
  kind: "bar" | "beat" | ""
  /** Taktnummer oder Schlag, wo einer beginnt */
  label: string
  /** Jeder zweite Schlag ist etwas heller. */
  even: boolean
}

/** Taktstriche und Schläge des Songs, je Schritt. Liegt ein Schlag zwischen zwei Schritten, zählt der nähere. */
export function stepMarks(pattern: Pattern, bars: readonly BarStretch[]): Mark[] {
  const marks = Array.from({ length: pattern.grid.steps }, (): Mark => ({ kind: "", label: "", even: false }))
  // Dieser Maßstab liefert höchstens etwa eine Linie je Schritt, auch bei sehr langen Patterns.
  for (const { tick, kind } of gridLines(bars, 0, pattern.length - 1, 12 / stepTicks(pattern))) {
    const mark = marks[stepOf(pattern, Math.round(tick))]
    if (!mark || kind === "sub" || mark.kind === "bar") continue
    const { bar, beat } = barBeat(bars, tick)
    mark.kind = kind
    mark.label = kind === "bar" ? `${bar}` : `.${beat}`
  }
  let even = false
  for (const mark of marks) {
    if (mark.kind === "bar") even = false
    else if (mark.kind === "beat") even = !even
    mark.even = even
  }
  return marks
}

export const STEP_KINDS = ["straight", "triplet"] as const
export type StepKind = (typeof STEP_KINDS)[number]

/** Notenwert eines Schritts, `null`: Die Schrittzahl geht in keinem auf. */
export function stepValue(length: number, steps: number): { kind: StepKind; value: string } | null {
  const perWhole = (PPQ * 4 * steps) / length
  for (const kind of STEP_KINDS) {
    const den = kind === "straight" ? perWhole : (perWhole * 2) / 3
    if (den >= 1 && den <= 128 && Number.isInteger(Math.log2(den))) return { kind, value: `1/${den}` }
  }
  return null
}

/** Schrittzahlen von 8 bis 64, bei denen ein Schritt ein Notenwert ist */
export const fittingSteps = (length: number, kind?: StepKind): number[] =>
  Array.from({ length: MAX_STEPS - MIN_STEPS + 1 }, (_, i) => MIN_STEPS + i).filter((steps) => {
    const value = stepValue(length, steps)
    return value !== null && (!kind || value.kind === kind)
  })

/** Schrittzahl der anderen Art: drei statt vier je Schlag und zurück. Geht das nicht auf, die nächstliegende. */
export function stepsFor(length: number, steps: number, kind: StepKind): number | null {
  const now = stepValue(length, steps)
  if (now?.kind === kind) return steps
  const ideal = now ? steps * (kind === "triplet" ? 3 / 4 : 4 / 3) : steps
  const far = (n: number) => Math.abs(Math.log(n / ideal))
  return fittingSteps(length, kind).reduce<number | null>((best, n) => (best === null || far(n) < far(best) ? n : best), null)
}
