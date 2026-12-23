// Änderungen aus dem Beatcomputer. Ein Strich mit der Maus ist ein Schritt im Verlauf, auch wenn er schon beim Ziehen klingt.
import { create } from "zustand"
import { cellNotes, clearStep, setGrid, setRow, setStep } from "../../edit/beat"
import type { Pattern } from "../../types"
import { editSong } from "../blockActions"
import { change } from "../piano/noteActions"
import { VELOCITY } from "../piano/roll"
import { useStudio } from "../store"
import { LANE_DEFAULT, withLane, type LaneKind } from "./laneModel"

export interface CellAt {
  step: number
  pitch: number
}

/**
 * Zusätzliche Zeilen je Pattern: von Hand hinzugefügt oder schon einmal bemalt. Sonst verschwände eine Zeile unter der
 * Maus, sobald ihr letztes Feld leer ist. Gehört nicht zum Song.
 */
export const useBeatRows = create<{ rows: Record<string, readonly number[]> }>()(() => ({ rows: {} }))
export const rowsId = (patternId: string): string => `${useStudio.getState().song?.id}/${patternId}`
export function keepRow(patternId: string, pitch: number): void {
  const { rows } = useBeatRows.getState()
  const id = rowsId(patternId)
  const own = rows[id] ?? []
  if (!own.includes(pitch)) useBeatRows.setState({ rows: { ...rows, [id]: [...own, pitch] } })
}

let strokes = 0

/** Ein Strich: Er setzt oder leert Felder, je nachdem, ob das erste leer war. Gesetzte Felder behalten ihren Anschlag. */
export class BeatStroke {
  readonly fills: boolean
  private readonly patternId: string
  private readonly merge = `beat-stroke-${++strokes}`
  private last: CellAt | null = null

  constructor(patternId: string, fills: boolean) {
    this.patternId = patternId
    this.fills = fills
  }

  /** Bemalt alles zwischen der letzten Stelle und dieser. `rows`: Tonhöhen von oben nach unten */
  to(at: CellAt, rows: readonly number[]): void {
    const from = this.last ?? at
    if (this.last?.step === at.step && this.last.pitch === at.pitch) return
    this.last = at
    const [a, b] = [rows.indexOf(from.pitch), rows.indexOf(at.pitch)]
    const count = Math.max(Math.abs(at.step - from.step), Math.abs(b - a))
    const cells = Array.from({ length: count + 1 }, (_, i): CellAt => {
      const way = count === 0 ? 0 : i / count
      return { step: Math.round(from.step + (at.step - from.step) * way), pitch: rows[Math.round(a + (b - a) * way)] }
    })
    for (const { pitch } of cells) keepRow(this.patternId, pitch)
    if (this.fills) change("beat_set", this.patternId, (p) => paint(p, cells, true), this.merge)
    else change("beat_clear", this.patternId, (p) => paint(p, cells, false), this.merge)
  }
}

/** Höchster Anschlag, siehe Spec: kein eigenes Feld an der Note */
export const ACCENT = 127
/** Wechselt ein gesetztes Feld zwischen Akzent und normalem Anschlag. */
export function toggleAccent(patternId: string, { step, pitch }: CellAt): void {
  change("beat_accent", patternId, (p) => {
    const loud = cellNotes(p, step, pitch).reduce((most, n) => Math.max(most, n[3]), 0)
    const notes = loud === 0 ? p.notes : setStep(p, step, pitch, loud === ACCENT ? VELOCITY : ACCENT).notes
    return { notes, chosen: new Set() }
  })
}

function paint(pattern: Pattern, cells: readonly CellAt[], fills: boolean) {
  let next = pattern
  for (const { step, pitch } of cells) {
    // Leeren ändert an einem leeren Feld nichts. Ein volles Feld bleibt beim Malen, wie es ist.
    const empty = clearStep(next, step, pitch).notes === next.notes
    if (empty !== fills) continue
    const { notes } = fills ? setStep(next, step, pitch, VELOCITY) : clearStep(next, step, pitch)
    next = { ...next, notes: notes as Pattern["notes"] }
  }
  return { notes: next.notes, chosen: new Set<Pattern["notes"][number]>() }
}

/**
 * Ein Strich in der Leiste. Gerechnet wird immer vom Stand vor dem Strich aus: So behalten mehrere Noten in einem Feld ihr
 * Verhältnis, auch wenn die Maus zwischendurch ganz unten war.
 */
export class LaneStroke {
  private readonly patternId: string
  private readonly base: Pattern
  private readonly pitch: number
  private readonly kind: LaneKind
  private readonly values = new Map<number, number>()
  private last: { step: number; value: number } | null = null

  constructor(patternId: string, base: Pattern, pitch: number, kind: LaneKind) {
    this.patternId = patternId
    this.base = base
    this.pitch = pitch
    this.kind = kind
  }

  fits(patternId: string, pitch: number, kind: LaneKind): boolean {
    return patternId === this.patternId && pitch === this.pitch && kind === this.kind
  }

  press(step: number, value: number): void {
    this.last = null
    this.to(step, value)
  }

  /** Zeichnet eine Linie von der letzten Säule bis zu dieser. */
  to(step: number, value: number): void {
    const from = this.last ?? { step, value }
    if (this.last?.step === step && this.last.value === value) return
    this.last = { step, value }
    const count = Math.abs(step - from.step)
    for (let i = count === 0 ? 0 : 1; i <= count; i++) {
      const way = count === 0 ? 1 : i / count
      const between = from.value + (value - from.value) * way
      this.values.set(from.step + Math.sign(step - from.step) * i, this.kind === "chance" ? Math.round(between * 100) / 100 : Math.round(between))
    }
    this.write()
  }

  /** Doppelklick: diese Säule auf den Standard */
  reset(step: number): void {
    this.values.set(step, LANE_DEFAULT[this.kind])
    this.write()
  }

  private write(): void {
    const { patternId, base, pitch, kind, values } = this
    const tool = () => ({ notes: withLane(base, pitch, kind, values), chosen: new Set<Pattern["notes"][number]>() })
    const merge = `beat-lane-${kind}-${pitch}`
    if (kind === "velocity") change("beat_velocity", patternId, tool, merge)
    else if (kind === "chance") change("beat_chance", patternId, tool, merge)
    else if (kind === "roll") change("beat_roll", patternId, tool, merge)
    else change("beat_shift", patternId, tool, merge)
  }
}

type SongEdit = Parameters<typeof editSong>[1]
/** Ändert Raster oder Zeilen, die Noten bleiben. Ohne Änderung bleibt auch der Song derselbe. */
const onPattern = (patternId: string, edit: (pattern: Pattern) => Pattern): SongEdit => (song) => {
  const pattern = song.patterns[patternId]
  const next = pattern && edit(pattern)
  return next === pattern ? song : { ...song, patterns: { ...song.patterns, [patternId]: next } }
}
export const setSteps = (patternId: string, steps: number): void => editSong("beat_steps", onPattern(patternId, (p) => setGrid(p, { steps })))
export const setSwing = (patternId: string, swing: number): void => editSong("beat_swing", onPattern(patternId, (p) => setGrid(p, { swing })), "beat-swing")

export const setRowMute = (patternId: string, pitch: number, mute: boolean): void => editSong("beat_row_mute", onPattern(patternId, (p) => setRow(p, pitch, { mute })))
export const setRowSolo = (patternId: string, pitch: number, solo: boolean): void => editSong("beat_row_solo", onPattern(patternId, (p) => setRow(p, pitch, { solo })))
/** `null`: wieder wie das Raster */
export const setRowSwing = (patternId: string, pitch: number, swing: number | null): void =>
  editSong("beat_row_swing", onPattern(patternId, (p) => setRow(p, pitch, { swing })), `beat-row-swing-${pitch}`)
