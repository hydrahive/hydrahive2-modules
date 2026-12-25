// Notenwerte glätten, nur für die Anzeige: Gespieltes liegt nie genau auf dem Raster und wäre sonst unlesbar. Es entstehen immer neue
// Noten, der Song und seine Patterns bleiben, wie sie sind. Reine Funktionen.
import { PPQ } from "../core/time"
import type { Note, Part } from "../types"
import { barIndex, type ScoreBar } from "./bars"

export const SMOOTH_GRIDS = { "1/4": PPQ, "1/8": PPQ / 2, "1/8t": PPQ / 3, "1/16": PPQ / 4, "1/16t": PPQ / 6, "1/32": PPQ / 8 } as const
export type SmoothGrid = keyof typeof SMOOTH_GRIDS

/** Gespeicherte Note, für die etwas auf dem Blatt steht, und ihr Block */
export interface Source {
  note: Note
  part: Part
}
/** Klingende Note, Anfang und Ende in Ticks */
export interface ScoreNote {
  start: number
  end: number
  pitch: number
  /** Meist eine. Mehrere, wenn gleiche Töne auf dem Blatt zusammenfallen. */
  sources?: readonly Source[]
}
/** Herkunft zweier Noten, die auf dem Blatt eine sind. Jede gespeicherte Note steht nur einmal darin. */
export function joinSources(a: readonly Source[] = [], b: readonly Source[] = []): readonly Source[] {
  const more = b.filter((x) => !a.some((y) => y.note === x.note && y.part === x.part))
  return more.length === 0 ? a : [...a, ...more]
}

/** Bis zu diesem Anteil der Note gilt eine Lücke oder Überlappung bis zur nächsten als Spielweise, nicht als Absicht. */
const SMALL = 1 / 3

/** Nächster Rasterpunkt. Gezählt wird ab dem Taktstrich, der nächste Taktstrich ist immer einer. */
function nearest({ start, end }: ScoreBar, tick: number, step: number): number {
  const low = start + Math.floor((tick - start) / step) * step, high = Math.min(end, low + step)
  return tick - low < high - tick ? low : high
}
/** Der Rasterpunkt danach */
function after(bars: readonly ScoreBar[], tick: number, step: number): number {
  const { start, end } = bars[barIndex(bars, tick)]
  return Math.min(end, start + (Math.floor((tick - start) / step) + 1) * step)
}

/** Rundet Anfang und Ende, jede Note bleibt mindestens einen Rasterschritt lang. Danach fallen kleine Lücken und Überlappungen weg. */
export function smoothNotes(notes: readonly ScoreNote[], bars: readonly ScoreBar[], grid: SmoothGrid): ScoreNote[] {
  const step = SMOOTH_GRIDS[grid], last = bars[bars.length - 1].end
  const round = (tick: number) => nearest(bars[barIndex(bars, tick)], Math.min(tick, last), step)
  const out = notes.flatMap(({ start, end, pitch, sources }): ScoreNote[] => {
    const from = round(start)
    return from >= last ? [] : [{ start: from, end: Math.max(round(end), after(bars, from, step)), pitch, sources }]
  })
  return joinSmall(singleNotes(out), step)
}

/** Dieselbe Taste gibt es nur einmal: Beginnen zwei zugleich, bleibt die längere und steht für beide. Sonst endet die frühere, wo die spätere beginnt. */
export function singleNotes(notes: readonly ScoreNote[]): ScoreNote[] {
  const sorted = [...notes].sort((a, b) => a.start - b.start || b.pitch - a.pitch || b.end - a.end)
  const lasts = new Map<number, ScoreNote>(), out: ScoreNote[] = []
  for (const note of sorted) {
    const before = lasts.get(note.pitch)
    if (before?.start === note.start) {
      if (note.sources) before.sources = joinSources(before.sources, note.sources)
      continue
    }
    if (before && before.end > note.start) before.end = note.start
    const own = { start: note.start, end: note.end, pitch: note.pitch, sources: note.sources }
    lasts.set(note.pitch, own)
    out.push(own)
  }
  return out
}

/** Reicht eine Note fast bis zum nächsten Anschlag oder etwas darüber, endet sie dort. `notes` ist nach Anfang geordnet. */
function joinSmall(notes: ScoreNote[], step: number): ScoreNote[] {
  let next = Infinity
  for (let i = notes.length - 1; i >= 0; i--) {
    const note = notes[i], later = notes[i + 1]
    if (later && later.start > note.start) next = later.start
    const off = Math.abs(note.end - next)
    if (off <= step && off <= (note.end - note.start) * SMALL) note.end = next
  }
  return notes
}
