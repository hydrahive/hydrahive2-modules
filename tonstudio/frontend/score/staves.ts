// Höhe auf dem Papier und Tonhöhe. Gezählt wird in Stufen: Linie und Zwischenraum im Wechsel, c' ist 28. Reine Funktionen.
import { DRUM_LINES, drumPlace } from "./drums"
import { keyAlter, NATURAL, spell, type Clef, type Letter, type Tonality } from "./spelling"

/** Ein System der Partitur, von oben gezählt */
export interface StaffInfo {
  trackId: string
  drums: boolean
  clef: Clef
}
/** Lage eines Systems in einer Zeile */
export interface StaffBox {
  /** Oberste Notenlinie in Pixeln */
  top: number
  /** Abstand zweier Linien */
  gap: number
}

const LETTERS: readonly Letter[] = ["C", "D", "E", "F", "G", "A", "B"]
const LINES = 5
export const stageOf = (step: Letter, octave: number): number => octave * 7 + LETTERS.indexOf(step)

/** Stufe der untersten Linie: e' im Violinschlüssel, G im Bassschlüssel. Schlagzeug zählt wie im Violinschlüssel. */
export const lowestLine = ({ sign, octave }: Clef): number => (sign === "F" ? stageOf("G", 2) : stageOf("E", 4)) + octave * 7

export const stageAt = ({ top, gap }: StaffBox, clef: Clef, y: number): number => lowestLine(clef) + Math.round((top + (LINES - 1) * gap - y) / (gap / 2))
export const stageY = ({ top, gap }: StaffBox, clef: Clef, stage: number): number => top + (LINES - 1) * gap - ((stage - lowestLine(clef)) * gap) / 2

/** Der Klang, dessen Linie am nächsten liegt */
const drumAt = (stage: number): (typeof DRUM_LINES)[number] =>
  DRUM_LINES.reduce((best, line) => (Math.abs(stageOf(line.step, line.octave) - stage) < Math.abs(stageOf(best.step, best.octave) - stage) ? line : best))

/** Tonhöhe an einer Stufe, mit den Vorzeichen der Tonart */
export function pitchAtStage(stage: number, tonality: Tonality, drums: boolean): number {
  if (drums) return drumAt(stage).pitch
  const step = LETTERS[((stage % 7) + 7) % 7]
  return NATURAL[step] + keyAlter(tonality, step) + 12 * (Math.floor(stage / 7) + 1)
}
/** Stufe, auf der ein Ton steht */
export function stageOfPitch(pitch: number, tonality: Tonality, drums: boolean): number {
  const { step, octave } = drums ? drumPlace(pitch) : spell(pitch, tonality)
  return stageOf(step, octave)
}

/** System, zu dem eine Höhe gehört: die Grenze liegt mitten zwischen zwei Systemen. */
export function staffAt(staves: readonly StaffBox[], y: number): number {
  const off = ({ top, gap }: StaffBox) => Math.max(top - y, y - top - (LINES - 1) * gap, 0)
  return staves.reduce((best, staff, i) => (off(staff) < off(staves[best]) ? i : best), 0)
}

/** Stufen, auf denen eine Note Hilfslinien braucht */
export function ledgers(stage: number, clef: Clef): number[] {
  const low = lowestLine(clef), high = low + (LINES - 1) * 2, out: number[] = []
  for (let s = low - 2; s >= stage; s -= 2) out.push(s)
  for (let s = high + 2; s <= stage; s += 2) out.push(s)
  return out
}

/** Um wie viele Klänge der Weg von Linie zu Linie geht, `stages`: Weg in Stufen ab dem Klang `pitch` */
export function drumSteps(pitch: number, stages: number): number {
  const place = drumPlace(pitch), from = stageOf(place.step, place.octave)
  return DRUM_LINES.indexOf(drumAt(from + stages)) - DRUM_LINES.indexOf(drumAt(from))
}
/** Klang so viele Linien weiter. `null`: So weit geht es nicht. Ohne Weg bleibt es derselbe, auch wenn sich zwei eine Linie teilen. */
export function drumMoved(pitch: number, steps: number): number | null {
  if (steps === 0) return pitch
  const place = drumPlace(pitch)
  return DRUM_LINES[DRUM_LINES.indexOf(drumAt(stageOf(place.step, place.octave))) + steps]?.pitch ?? null
}
