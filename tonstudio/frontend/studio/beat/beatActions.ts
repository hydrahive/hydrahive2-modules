// Änderungen aus dem Beatcomputer. Ein Strich mit der Maus ist ein Schritt im Verlauf, auch wenn er schon beim Ziehen klingt.
import { create } from "zustand"
import { clearStep, setGrid, setRow, setStep } from "../../edit/beat"
import type { Pattern } from "../../types"
import { editSong } from "../blockActions"
import { change } from "../piano/noteActions"
import { VELOCITY } from "../piano/roll"
import { useStudio } from "../store"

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
