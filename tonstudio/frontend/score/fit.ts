// Passt Noten auf das feinste Raster ein, das sich schreiben lässt: Zweiunddreißigstel oder, je Viertel, Triolen. Ab hier zählen alle
// Stellen auf dem Blatt (`ScoreBar.at`). Reine Funktionen.
import { PPQ } from "../core/time"
import { barIndex, isCompound, SMALLEST, toSheet, type ScoreBar } from "./bars"
import { singleNotes, type ScoreNote } from "./smooth"
import { TRIPLET_STEP, type TripletRange } from "./values"

export interface Fitted {
  /** Nach Anfang geordnet, jede Taste nur einmal zur selben Zeit */
  notes: ScoreNote[]
  /** Je Takt die Viertel mit Triolen, gezählt ab dem Taktstrich */
  triplets: TripletRange[][]
}

const off = (tick: number, step: number): number => { const over = tick % step; return Math.min(over, step - over) }

/** Abstand aller Stellen eines Viertels zum geraden und zum Triolen-Raster */
class Leaning {
  straight = 0
  triplet = 0
  add(inside: number): void {
    this.straight += off(inside, SMALLEST)
    this.triplet += off(inside, TRIPLET_STEP)
  }
  /** Im Zweifel gerade: Ungenau Gespieltes sähe sonst nach Triolen aus. */
  get leans(): boolean { return this.triplet * 2 < this.straight }
}

export function fitNotes(notes: readonly ScoreNote[], bars: readonly ScoreBar[]): Fitted {
  const last = bars[bars.length - 1], sheetEnd = last.at + last.length
  const placed = notes.map(({ start, end, pitch, sources }) => ({ start: Math.min(sheetEnd - 1, toSheet(bars, start)), end: Math.min(sheetEnd, toSheet(bars, end)), pitch, sources }))
  const starts = new Map<string, Leaning>(), ends = new Map<string, Leaning>()
  /** Viertel, in dem die Stelle liegt. `null`: Dort gibt es keine Triolen. */
  const beatOf = (tick: number) => {
    const index = barIndex(bars, tick, "at"), bar = bars[index], beat = Math.floor((tick - bar.at) / PPQ)
    return isCompound(bar) || (beat + 1) * PPQ > bar.length ? null : { index, beat, name: `${index}/${beat}`, from: bar.at + beat * PPQ }
  }
  const count = (map: Map<string, Leaning>, tick: number) => {
    const found = beatOf(tick)
    if (!found) return
    let sum = map.get(found.name)
    if (!sum) map.set(found.name, sum = new Leaning())
    sum.add(tick - found.from)
  }
  for (const { start, end } of placed) { count(starts, start); count(ends, end) }
  // Die Anfänge entscheiden. Nur wo sie auf beide Raster gleich gut passen, zählen die Enden.
  const isTriplet = (name: string) => {
    const [a, b] = [starts.get(name), ends.get(name)]
    return a && a.straight !== a.triplet ? a.leans : b?.leans ?? false
  }
  const triplets: TripletRange[][] = bars.map(() => [])
  for (const name of new Set([...starts.keys(), ...ends.keys()])) {
    const [index, beat] = name.split("/").map(Number)
    if (isTriplet(name)) triplets[index].push({ from: beat * PPQ, to: (beat + 1) * PPQ })
  }
  for (const list of triplets) list.sort((a, b) => a.from - b.from)

  /** Rasterschritt an dieser Stelle und von wo er zählt */
  const gridAt = (tick: number) => {
    const bar = bars[barIndex(bars, tick, "at")], inside = tick - bar.at
    const range = triplets[barIndex(bars, tick, "at")].find((r) => r.from <= inside && inside < r.to)
    return range ? { step: TRIPLET_STEP, from: bar.at + range.from } : { step: SMALLEST, from: bar.at }
  }
  const snap = (tick: number) => { const { step, from } = gridAt(tick); return from + Math.round((tick - from) / step) * step }
  const fitted = placed.map(({ start, end, pitch, sources }): ScoreNote => {
    let from = snap(start)
    if (from >= sheetEnd) from = sheetEnd - gridAt(sheetEnd - 1).step
    return { start: from, end: Math.max(end >= sheetEnd ? sheetEnd : snap(end), from + gridAt(from).step), pitch, sources }
  })
  return { notes: singleNotes(fitted), triplets }
}
