// Arpeggiator: löst gewählte Akkorde in einzelne Noten auf. Reine Funktion in der Form von noteList.ts.
//
// Er arbeitet wie ein Gerät, dem man die gewählten Noten auf der Tastatur vorspielt:
// - Jeder Einsatz beginnt einen neuen Akkord, und das Muster fängt von vorn an. Einsätze dichter als `CHORD_TICKS`
//   gehören zusammen: Eingespielte Akkorde liegen nie genau übereinander.
// - Mitspielen darf, was gerade klingt. Ein gehaltener Basston bleibt so über mehrere Akkorde dabei.
// - Eine gehaltene Note spielt einen Schritt nur mit, wenn sie mindestens den halben Schritt klingt. Sonst mischte sich
//   beim gebundenen Spiel der alte Akkord in den neuen, und am Ende blieben Stummel. Ein neuer Akkord bekommt
//   immer mindestens einen Schritt.
// - Keine Note klingt über das Ende ihres Akkords hinaus, keine beginnt hinter dem Pattern.
import { seededRandom } from "../core/random"
import type { Note, Pattern } from "../types"
import { EditError } from "./errors"
import { LIMITS } from "./limits"
import { changeNote, noteEnd, outweighs, pickNotes, replaceNotes, TOP_PITCH } from "./noteEdits"
import type { NoteEdit, NoteSet } from "./noteList"
import { CHORD_TICKS } from "./noteTransform"
import { clamp, whole } from "./parts"

/** `updown` wiederholt die Töne an den Wendepunkten nicht. `played`: in der Reihenfolge der Einsätze. */
export const ARPEGGIO_MODES = ["up", "down", "updown", "played", "random"] as const
export type ArpeggioMode = (typeof ARPEGGIO_MODES)[number]

export interface ArpeggioOptions {
  mode: ArpeggioMode
  /** Abstand der Noten in Ticks */
  step: number
  /** Länge als Anteil des Schritts, über 0 bis 1. Mindestens ein Tick bleibt. */
  gate: number
  /** Umfang 1 bis 4: Der Akkord wiederholt sich nach oben. Töne über 127 fallen weg. */
  octaves: number
  /** Nur für `random`: Derselbe Startwert ergibt dasselbe Arpeggio. */
  seed?: number
}

/** Ein Ton im Vorrat: die Note, von der Anschlag und Zusatz kommen, und die gespielte Höhe */
interface Tone {
  source: Note
  pitch: number
}

/** Ein Durchlauf des Musters. Jede Tonhöhe kommt einmal vor, bei `updown` hin und zurück. */
function sequenceOf(held: readonly Note[], mode: ArpeggioMode, octaves: number): Tone[] {
  const tones = new Map<number, Tone>()
  for (let octave = 0; octave < octaves; octave++) {
    for (const source of held) {
      const pitch = source[2] + 12 * octave
      // Reicht der Akkord selbst über eine Oktave, gilt für doppelte Töne die gespielte Note.
      if (pitch <= TOP_PITCH && !tones.has(pitch)) tones.set(pitch, { source: held.find((n) => n[2] === pitch) ?? source, pitch })
    }
  }
  const out = [...tones.values()]
  if (mode === "played" || mode === "random") return out
  out.sort((a, b) => a.pitch - b.pitch)
  if (mode === "down") out.reverse()
  return mode === "updown" ? [...out, ...out.slice(1, -1).reverse()] : out
}

/** Noten, die fast gleichzeitig beginnen, nach Zeit. Bei gleichem Einsatz zählt die Reihenfolge der Liste. */
export function onsets(notes: readonly Note[]): Note[][] {
  const out: Note[][] = []
  for (const note of [...notes].sort((a, b) => a[0] - b[0])) {
    const last = out[out.length - 1]
    if (last && note[0] - last[0][0] < CHORD_TICKS) last.push(note)
    else out.push([note])
  }
  return out
}

/**
 * Ersetzt die gewählten Noten durch ein Arpeggio, das danach ausgewählt ist. Jede Note übernimmt Anschlag und Zusatz
 * der Note, aus der sie entsteht. Nicht gewählte Noten bleiben, auch wo das Arpeggio auf ihnen liegt. Ungültige
 * Angaben ändern nichts, zu viele Noten: `EditError`.
 */
export function arpeggiateNotes(pattern: Pattern, chosen: NoteSet, options: ArpeggioOptions): NoteEdit {
  const { mode } = options
  const { length } = pattern
  // Noten, die außerhalb des Patterns beginnen, klingen nie und bleiben, wie sie sind.
  const group = pickNotes(pattern, chosen).filter((n) => n[0] >= 0 && n[0] < length)
  if (group.length === 0 || ![options.step, options.gate, options.octaves].every(Number.isFinite)) return replaceNotes(pattern, chosen, (n) => n)
  const step = Math.max(1, whole(options.step))
  const duration = Math.max(1, whole(step * clamp(options.gate, 0, 1)))
  const octaves = clamp(whole(options.octaves), 1, 4)
  const random = seededRandom(options.seed ?? 1)

  const made: Note[] = []
  let held: Note[] = []
  const chords = onsets(group)
  chords.forEach((chord, i) => {
    const start = chord[0][0]
    const end = chords[i + 1]?.[0][0] ?? Infinity
    /** So weit klingt die Note in diesem Akkord */
    const until = (n: Note) => Math.min(noteEnd(n), end)
    const lasts = (tick: number) => (n: Note) => until(n) - tick >= step / 2
    // Je Tonhöhe eine Note. Neu angeschlagen gilt sie statt der gehaltenen, wie auf einer Tastatur.
    const fresh = new Map<number, Note>()
    for (const n of chord) {
      const known = fresh.get(n[2])
      if (!known || outweighs(n, known)) fresh.set(n[2], n)
    }
    held = [...held.filter((n) => !fresh.has(n[2]) && lasts(start)(n)), ...fresh.values()]

    let playing = held
    let sequence = sequenceOf(playing, mode, octaves)
    let previous = -1
    for (let k = 0; ; k++) {
      const tick = start + k * step
      if (tick >= length || tick >= end) break
      if (k > 0) {
        const still = playing.filter(lasts(tick))
        if (still.length === 0) break
        if (still.length < playing.length) {
          playing = still
          sequence = sequenceOf(playing, mode, octaves)
          previous = -1
        }
      }
      let index = k % sequence.length
      if (mode === "random") {
        // Nie zweimal derselbe Ton nacheinander, solange es einen anderen gibt
        const others = previous >= 0 && sequence.length > 1
        index = Math.floor(random() * (sequence.length - (others ? 1 : 0)))
        if (others && index >= previous) index++
        previous = index
      }
      // Vor dem Anlegen geprüft: Ein winziger Schritt unter langen Noten hielte sonst den Browser an.
      if (made.length >= LIMITS.notes) throw new EditError("notes", LIMITS.notes)
      const { source, pitch } = sequence[index]
      const room = playing.reduce((most, n) => Math.max(most, until(n)), 0) - tick
      made.push(changeNote(source, tick, clamp(duration, 1, Math.max(1, room)), pitch))
    }
  })

  const arpeggio = new Set(made)
  const replaced = new Set(group)
  if (made.length === group.length && group.every((n) => arpeggio.has(n))) return replaceNotes(pattern, chosen, (n) => n)
  const outside = pickNotes(pattern, chosen).filter((n) => !replaced.has(n))
  return { notes: pattern.notes.filter((n) => !replaced.has(n)).concat(made), chosen: new Set([...outside, ...made]) }
}
