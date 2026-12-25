// Schreibweise: Vorzeichen nach Tonart, Schlüssel nach Lage, ein oder zwei Systeme. Reine Funktionen.
import { parseChord } from "../edit/chordNames"
import type { ScoreNote } from "./smooth"

export type Letter = "C" | "D" | "E" | "F" | "G" | "A" | "B"
export interface Spelled {
  step: Letter
  /** −1: b, 0: keins, 1: # */
  alter: -1 | 0 | 1
  octave: number
}
export interface Tonality {
  /** Kreuze, negativ: Bes. −7 bis 7 */
  fifths: number
  minor: boolean
}

const FIFTHS = "FCGDAEB"
/** Halbtöne über dem C */
export const NATURAL: Record<Letter, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/** Tonart des Songs, `null`: keine oder eine unbekannte. Mehr als sieben Vorzeichen (G#-Dur) werden als As-Dur geschrieben. */
export function tonalityOf(name: string | null): Tonality | null {
  const tonic = name === null ? null : parseChord(name)
  if (!tonic || tonic.bass !== null || (tonic.quality !== "" && tonic.quality !== "m")) return null
  const minor = tonic.quality === "m", accidental = tonic.root[1] === "#" ? 7 : tonic.root[1] === "b" ? -7 : 0
  const fifths = FIFTHS.indexOf(tonic.root[0]) - 1 + accidental - (minor ? 3 : 0)
  return { fifths: fifths > 7 ? fifths - 12 : fifths < -7 ? fifths + 12 : fifths, minor }
}

/** Vorschlag, wenn der Song keine Tonart hat: Sie trifft die meisten Noten und kommt mit wenigen Vorzeichen aus. */
export function guessTonality(notes: readonly ScoreNote[]): Tonality {
  const weight = new Array<number>(12).fill(0)
  for (const { start, end, pitch } of notes) weight[pitch % 12] += end - start
  let best = 0, most = -1
  for (const fifths of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]) {
    const root = (((fifths * 7) % 12) + 12) % 12, sum = [0, 2, 4, 5, 7, 9, 11].reduce((a, x) => a + weight[(root + x) % 12], 0)
    if (sum > most * 1.0001) [best, most] = [fifths, sum]
  }
  return { fifths: best, minor: false }
}

/** Vorzeichen, das die Tonart diesem Ton gibt */
export function keyAlter({ fifths }: Tonality, step: Letter): -1 | 0 | 1 {
  const place = FIFTHS.indexOf(step)
  return fifths > place ? 1 : -fifths > 6 - place ? -1 : 0
}

const tables = new Map<string, readonly Pick<Spelled, "step" | "alter">[]>()
/** Schreibweise aller zwölf Töne in dieser Tonart */
function tableOf(tonality: Tonality): readonly Pick<Spelled, "step" | "alter">[] {
  const { fifths, minor } = tonality, name = `${fifths}${minor}`
  let table = tables.get(name)
  if (table) return table
  // Leitereigene zuerst, dann ohne Vorzeichen, dann mit # oder b, wie es zur Tonart passt.
  const order: (-1 | 0 | 1)[] = fifths < 0 ? [0, -1, 1] : [0, 1, -1]
  // In Moll steht der Leitton als erhöhte siebte Stufe da: G# in a-Moll, F# in g-Moll.
  const tonic = ((((fifths + (minor ? 3 : 0)) * 7) % 12) + 12) % 12, leading = (tonic + 11) % 12
  const letters = Object.keys(NATURAL) as Letter[]
  const same = (tone: number, step: Letter, alter: number) => (NATURAL[step] + alter + 12) % 12 === tone
  table = Array.from({ length: 12 }, (_, tone) => {
    const own = letters.find((step) => same(tone, step, keyAlter(tonality, step)))
    if (own) return { step: own, alter: keyAlter(tonality, own) }
    if (minor && tone === leading) {
      const raised = letters.find((step) => keyAlter(tonality, step) < 1 && same(tone, step, keyAlter(tonality, step) + 1))
      if (raised) return { step: raised, alter: (keyAlter(tonality, raised) + 1) as 0 | 1 }
    }
    for (const alter of order) {
      const step = letters.find((x) => same(tone, x, alter))
      if (step) return { step, alter }
    }
    return { step: "C", alter: 0 }
  })
  tables.set(name, table)
  return table
}

export function spell(pitch: number, tonality: Tonality): Spelled {
  const { step, alter } = tableOf(tonality)[pitch % 12]
  // B# gehört zur Oktave darunter, Cb zu der darüber: Gezählt wird der Buchstabe.
  return { step, alter, octave: Math.floor((pitch - alter) / 12) - 1 }
}

export interface Clef {
  sign: "G" | "F" | "percussion"
  line: number
  /** Eine Oktave höher (1) oder tiefer (−1) gemeint */
  octave: -1 | 0 | 1
}
const TREBLE: Clef = { sign: "G", line: 2, octave: 0 }
const BASS: Clef = { sign: "F", line: 4, octave: 0 }
/** Ab dem eingestrichenen C steht eine Note im oberen System. */
export const SPLIT_PITCH = 60

/** Tonhöhe, unter der dieser Anteil der Noten liegt. `pitches` ist geordnet. */
const share = (pitches: readonly number[], part: number) => pitches[Math.min(pitches.length - 1, Math.floor(pitches.length * part))]

/** Schlüssel der Systeme von oben. Einzelne Ausreißer zählen nicht, zwei Systeme gibt es nur, wenn beide Lagen wirklich vorkommen. */
export function clefsFor(notes: readonly ScoreNote[]): Clef[] {
  const pitches = notes.map((n) => n.pitch).sort((a, b) => a - b)
  if (pitches.length === 0) return [TREBLE]
  const [low, middle, high] = [share(pitches, 0.1), share(pitches, 0.5), share(pitches, 0.9)]
  if (low < 53 && high > 67) return [TREBLE, BASS]
  if (middle < 57) return [middle < 36 ? { ...BASS, octave: -1 } : BASS]
  return [middle > 90 ? { ...TREBLE, octave: 1 } : TREBLE]
}

/** Buchstabe und Vorzeichen eines Grundtons in der Schreibweise von chordNames.ts, für Akkordsymbole */
export const rootParts = (root: string): { step: Letter; alter: -1 | 0 | 1 } => ({ step: root[0] as Letter, alter: root[1] === "#" ? 1 : root[1] === "b" ? -1 : 0 })
