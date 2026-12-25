// Schlagzeug auf einem System: Jeder Klang hat seine Linie, Becken stehen als Kreuz. Reine Funktionen.
import { barIndex, groupOf, type ScoreBar } from "./bars"
import type { ScoreNote } from "./smooth"
import type { Letter } from "./spelling"
import { writeSpan, type TripletRange } from "./values"

export interface DrumPlace {
  step: Letter
  octave: number
  head: "normal" | "x" | "diamond"
}

/** Übliche Lage, gezählt wie im Violinschlüssel. Tonhöhen nach General MIDI */
const PLACES: readonly (readonly [pitches: readonly number[], step: Letter, octave: number, head: DrumPlace["head"]])[] = [
  [[35, 36], "F", 4, "normal"], [[38, 40], "C", 5, "normal"], [[37], "C", 5, "x"], [[41], "G", 4, "normal"], [[43], "A", 4, "normal"], [[45, 47], "D", 5, "normal"], [[48, 50], "E", 5, "normal"],
  [[42, 46], "G", 5, "x"], [[44], "D", 4, "x"], [[49, 52, 55, 57], "A", 5, "x"], [[51, 59], "F", 5, "x"], [[53], "F", 5, "diamond"],
]
const known = new Map(PLACES.flatMap(([pitches, step, octave, head]) => pitches.map((p): [number, DrumPlace] => [p, { step, octave, head }])))
/** Je Linie der Klang, der dort zuerst gemeint ist, von unten nach oben */
export const DRUM_LINES: readonly { pitch: number; step: Letter; octave: number }[] = [
  [44, "D", 4], [36, "F", 4], [41, "G", 4], [43, "A", 4], [38, "C", 5], [45, "D", 5], [48, "E", 5], [51, "F", 5], [42, "G", 5], [49, "A", 5],
].map(([pitch, step, octave]) => ({ pitch: pitch as number, step: step as Letter, octave: octave as number }))
/** Was keine übliche Lage hat (Bongos, Triangel …), steht auf der obersten Zwischenlinie als Raute. */
export const drumPlace = (pitch: number): DrumPlace => known.get(pitch) ?? { step: "E", octave: 5, head: "diamond" }

/**
 * Wie lange eine Trommel klingt, steht nicht im Blatt: Jeder Schlag reicht bis zum nächsten, höchstens bis zum Ende seiner Zählzeit, und
 * bleibt ein einzelner Notenwert ohne Bogen. `notes` kommt aus `fitNotes`, zählt also auf dem Blatt.
 */
export function drumHits(notes: readonly ScoreNote[], bars: readonly ScoreBar[], triplets: readonly TripletRange[][]): ScoreNote[] {
  const starts = [...new Set(notes.map((n) => n.start))], ends = new Map<number, number>()
  starts.forEach((start, i) => {
    const index = barIndex(bars, start, "at"), bar = bars[index], group = groupOf(bar), from = start - bar.at
    const to = Math.min(bar.length, (Math.floor(from / group) + 1) * group, (starts[i + 1] ?? Infinity) - bar.at)
    ends.set(start, start + writeSpan(bar, triplets[index], from, to, false)[0].length)
  })
  return notes.map((n) => ({ ...n, end: ends.get(n.start)! }))
}
