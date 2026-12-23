// Mitgelieferte Start-Beats für den Beatcomputer: reine Daten und ihre Umrechnung in ein Pattern, keine Oberfläche.
//
// Alle Beats sind selbst gebaut, aus den allgemein bekannten Grundmustern ihres Stils. Keiner ist der Nachbau eines
// bestimmten Songs, und keiner stammt aus einer fremden MIDI-Datei.
//
// Je Zeile steht ein Instrument, je Zeichen ein Schritt. Leerzeichen trennen die Schläge, „|“ die Takte, beide zählen nicht:
//   .  nichts     g  Geisternote     s  leise     x  normal     X  laut     A  Akzent
import { PPQ } from "../core/time"
import type { Note, NoteExtra, Pattern } from "../types"

/** Anschlag je Zeichen. Bis 50 gilt ein Snare-Schlag als Geisternote, 127 als Akzent (siehe edit/beat.ts). */
const LEVELS: Readonly<Record<string, number>> = { g: 32, s: 60, x: 88, X: 108, A: 127 }

// Schlagzeug-Belegung nach GM
const KICK = 36
const SNARE = 38
const HAT = 42
const OPEN_HAT = 46

/** Instrument, Schritte, Zusätze je Schritt (ab 0 über alle Takte gezählt) */
type Row = readonly [pitch: number, hits: string, extras?: Readonly<Record<number, NoteExtra>>]

interface BeatData {
  style: string
  bpm: number
  num: number
  den: number
  /** Wie `Pattern.grid.swing`, fehlt er, ist der Beat gerade. Beats im Triolen-Raster brauchen keinen. */
  swing?: number
  rows: readonly Row[]
}

const BEATS = {
  rock: {
    style: "Rock", bpm: 118, num: 4, den: 4,
    rows: [
      [HAT, "      X.x. X.x. X.x. X.x. | X.x. X.x. X.x. X..."],
      [OPEN_HAT, " .... .... .... .... | .... .... .... ..x."],
      [SNARE, "    .... A... .... A... | .... A... .... A..."],
      [KICK, "     X... .... X.x. .... | X... ..x. X... ...."],
    ],
  },
} satisfies Record<string, BeatData>

export type BeatId = keyof typeof BEATS

export interface StartBeat {
  /** Name in der Oberfläche: `beat_${id}` in texts.ts */
  id: BeatId
  style: string
  /** Vorschlag in Vierteln je Minute, auch bei Achtel-Takten. Das Pattern selbst kennt kein Tempo. */
  bpm: number
  num: number
  den: number
  bars: number
}

const data = (id: BeatId): BeatData => BEATS[id]
const barsOf = ({ rows }: BeatData) => rows[0][1].split("|").length
const cells = (hits: string) => [...hits.replace(/[\s|]/g, "")]

/** Alle Start-Beats in der Reihenfolge, in der sie angeboten werden */
export const startBeats: readonly StartBeat[] = (Object.keys(BEATS) as BeatId[]).map((id) => {
  const { style, bpm, num, den } = data(id)
  return { id, style, bpm, num, den, bars: barsOf(data(id)) }
})

/**
 * Baut den Beat als neues Pattern. Jeder Aufruf liefert eigene Objekte, zwei Blöcke teilen sich also nie eine Note. Den
 * Namen gibt der Aufrufer mit, er hängt an der Sprache. Eine Note dauert einen Schritt, wie bei `setStep`.
 */
export function beatPattern(id: BeatId, name = ""): Pattern {
  const beat = data(id)
  const steps = cells(beat.rows[0][1]).length
  const length = (barsOf(beat) * beat.num * PPQ * 4) / beat.den
  const at = (step: number) => Math.round((step * length) / steps)
  const notes = beat.rows.flatMap(([pitch, hits, extras]) => cells(hits).flatMap((cell, step): Note[] => {
    if (cell === ".") return []
    const extra = extras?.[step]
    const [tick, velocity] = [at(step), LEVELS[cell]]
    return [extra ? [tick, at(step + 1) - tick, pitch, velocity, { ...extra }] : [tick, at(step + 1) - tick, pitch, velocity]]
  }))
  notes.sort((a, b) => a[0] - b[0] || a[2] - b[2])
  return { name, kind: "drums", length, grid: { steps, swing: beat.swing ?? 0 }, notes, events: [] }
}
