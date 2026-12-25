// Schreibweise für die Noten der Song-Vorlagen und ihre Umrechnung in Patterns, keine Oberfläche. Schlagzeug kommt aus
// beats/startBeats.ts.
//
// Akkordfolge: je Takt ein Akkord, „Am F C G“. „F+G“ sind zwei Akkorde in einem Takt, jeder bekommt die Hälfte.
// Rhythmus: je Zeichen ein Sechzehntel. Leerzeichen trennen die Schläge, „|“ die Takte, beide zählen nicht. Ist das Muster
// kürzer als die Akkordfolge, wiederholt es sich.
//   .  nichts     -  Ton hält an     s x X  alle Töne, leise, normal, laut
//   Bass:         1  Grundton        3 5    Terz und Quinte darüber     8  Oktave darüber
//   Akkorde:      1 bis 5            einzelner Ton des Griffs von unten, 5 ist der unterste eine Oktave höher
// Melodie: Ton und Dauer in Sechzehnteln, „E4:4 G4:2 -:2“, „-“ ist eine Pause. „!“ dahinter macht den Ton lauter.
import { PPQ } from "../core/time"
import { chordTones, pitchClass } from "../edit/chordNames"
import type { Note, Pattern } from "../types"

export const BAR = 4 * PPQ
export const STEP = PPQ / 4
const STEPS = BAR / STEP
const LEVELS: Readonly<Record<string, number>> = { s: 62, x: 82, X: 104 }
const NORMAL = 84

export interface ChordAt {
  tick: number
  length: number
  name: string
}

/** Zerlegt eine Akkordfolge. Alle Vorlagen stehen im 4/4-Takt. */
export function chordsOf(progression: string): ChordAt[] {
  return progression.trim().split(/\s+/).flatMap((bar, i) => {
    const names = bar.split("+")
    const length = BAR / names.length
    return names.map((name, k) => ({ tick: i * BAR + k * length, length, name }))
  })
}
export const barsOf = (progression: string): number => progression.trim().split(/\s+/).length

const tonesOf = (name: string) => {
  const found = chordTones(name)
  if (!found || found.bass === null) throw new Error(`Unbekannter Akkord: ${name}`)
  return { tones: found.tones, bass: found.bass }
}
/** Tiefster Ton dieser Tonklasse ab `low` */
const above = (low: number, tone: number) => low + ((((tone - low) % 12) + 12) % 12)

/** Griff mit den Tönen in enger Lage ab `low`. So springt die Hand zwischen den Akkorden wenig. */
export const voicing = (name: string, low: number): number[] => tonesOf(name).tones.map((t) => above(low, t)).sort((a, b) => a - b)

const cells = (rhythm: string) => [...rhythm.replace(/[\s|]/g, "")]
const pattern = (name: string, length: number, notes: Note[]): Pattern =>
  ({ name, kind: "notes", length, grid: { steps: length / STEP, swing: 0 }, notes: notes.sort((a, b) => a[0] - b[0] || a[2] - b[2]), events: [] })

/** Geht das Muster durch und fragt je Anschlag nach den Tönen. Ein neuer Akkord beendet, was noch hält. */
function played(progression: string, rhythm: string, pitches: (cell: string, chord: string) => number[]): Note[] {
  const row = cells(rhythm), steps = barsOf(progression) * STEPS
  if (row.length === 0 || row.length % STEPS !== 0) throw new Error(`Das Muster braucht ganze Takte: ${rhythm}`)
  return chordsOf(progression).flatMap(({ tick, length, name }) => {
    const from = tick / STEP, to = Math.min(steps, from + length / STEP)
    const out: Note[] = []
    for (let i = from; i < to; i++) {
      const cell = row[i % row.length]
      if (cell === "." || cell === "-") continue
      let end = i + 1
      while (end < to && row[end % row.length] === "-") end++
      for (const pitch of pitches(cell, name)) out.push([i * STEP, (end - i) * STEP, pitch, LEVELS[cell] ?? NORMAL])
    }
    return out
  })
}

/** Basslinie. Der Grundton (oder der Ton hinter „/“) liegt in der Oktave ab `low`. */
export function bassPattern(name: string, progression: string, rhythm: string, low = 28): Pattern {
  return pattern(name, barsOf(progression) * BAR, played(progression, rhythm, (cell, chord) => {
    const { tones, bass } = tonesOf(chord), root = above(low, bass)
    if (cell === "8") return [root + 12]
    if (cell === "3" || cell === "5") return [above(root, tones[cell === "3" ? 1 : 2])]
    return [root]
  }))
}

/** Akkorde, ganz oder zerlegt */
export function chordPattern(name: string, progression: string, rhythm: string, low = 55): Pattern {
  return pattern(name, barsOf(progression) * BAR, played(progression, rhythm, (cell, chord) => {
    const all = voicing(chord, low)
    if (cell in LEVELS) return all
    const index = Number(cell) - 1
    if (!(index >= 0)) throw new Error(`Unbekanntes Zeichen im Muster: ${cell}`)
    return [index < all.length ? all[index] : all[index % all.length] + 12]
  }))
}

/** Melodie über ganze Takte. Der Rest des letzten Takts bleibt still. */
export function melodyPattern(name: string, text: string): Pattern {
  let step = 0
  const notes: Note[] = []
  for (const word of text.replaceAll("|", " ").trim().split(/\s+/)) {
    const found = /^(?:-|([A-G][#b]?)(\d)):(\d+)(!?)$/.exec(word)
    if (!found) throw new Error(`Unbekannte Note: ${word}`)
    const [, letter, octave, length, accent] = found
    // C4 ist 60, wie überall im Studio.
    if (letter) notes.push([step * STEP, Number(length) * STEP, 12 * (Number(octave) + 1) + pitchClass(letter), accent ? 106 : 90])
    step += Number(length)
  }
  return pattern(name, Math.ceil(step / STEPS) * BAR, notes)
}
