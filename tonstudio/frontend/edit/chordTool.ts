// Akkord-Werkzeug: Akkorde mit einem Klick setzen und umkehren. Reine Funktionen in der Form von noteList.ts.
import type { Note, Pattern } from "../types"
import { onsets } from "./arpeggio"
import { QUALITIES, type Quality } from "./chordNames"
import { addNote, changeNote, pickNotes, pitchOf, replaceNotes, span, TOP_PITCH } from "./noteEdits"
import type { NoteEdit, NoteSet } from "./noteList"
import { clamp, whole } from "./parts"
import { SCALES, scalePitches, snapPitch, type Scale } from "./scales"

/** `scale`: Dreiklang aus Tönen der Tonleiter, `scale7`: mit Septime. Welcher Akkord das ist, hängt von der Stufe ab. */
export type ChordShape = Quality | "scale" | "scale7"

export interface ChordOptions {
  shape: ChordShape
  /** So viele Töne wandern von unten eine Oktave nach oben. */
  inversion?: number
  /** Nur für `scale` und `scale7`. Ohne Tonleiter entsteht ein Dur-Dreiklang, bei `scale7` mit großer Septime. */
  scale?: Scale | null
}

/** Akkordtöne aus der Leiter: jeder zweite Ton. Leitern mit 5 oder 6 Tönen nehmen ihr Dur oder Moll. */
function fromScale(scale: Scale, pitch: number, tones: number): number[] {
  const full = SCALES[scale.kind].length === 7 ? scale : { ...scale, kind: scale.kind === "pentatonic" ? "major" as const : "minor" as const }
  const root = snapPitch(full, pitch)
  // Eine Oktave tiefer gerechnet, damit ganz oben nichts fehlt
  const low = root % 12
  const all = scalePitches(full)
  const first = all.indexOf(low)
  return Array.from({ length: tones }, (_, i) => all[first + 2 * i] - low + root)
}

/**
 * Tonhöhen eines Akkords, aufsteigend. `pitch` ist der Grundton, auch bei Umkehrungen, bei `scale` der nächste Leiterton.
 * Reicht er über 127 hinaus, rückt der ganze Akkord um Oktaven nach unten.
 */
export function chordPitches(pitch: number, { shape, inversion = 0, scale = null }: ChordOptions): number[] {
  const at = clamp(whole(pitch), 0, TOP_PITCH)
  let pitches: number[]
  if (shape !== "scale" && shape !== "scale7") {
    // Die None steht im Akkord-Aufbau als Sekunde, gespielt wird sie oben.
    pitches = QUALITIES[shape].map((n, i, all) => at + n + (i > 0 && n < all[i - 1] ? 12 : 0))
  } else if (scale) pitches = fromScale(scale, at, shape === "scale" ? 3 : 4)
  else pitches = QUALITIES[shape === "scale" ? "" : "maj7"].map((n) => at + n)
  const turns = clamp(whole(inversion), 0, pitches.length - 1)
  // Erst über den höchsten Ton hinaus ist es eine Umkehrung, beim Nonenakkord sind das zwei Oktaven.
  for (let i = 0; i < turns; i++) pitches = [...pitches.slice(1), raise(pitches[0], pitches[pitches.length - 1])]
  while (pitches[pitches.length - 1] > TOP_PITCH) pitches = pitches.map((p) => p - 12)
  return pitches
}

/** Um Oktaven nach oben, bis der Ton über `top` liegt */
const raise = (pitch: number, top: number) => pitch + 12 * (Math.floor((top - pitch) / 12) + 1)

/** Setzt einen Akkord. Beginnt ein Ton dort schon, bleibt er. Ausgewählt sind danach alle Töne des Akkords. */
export function placeChord(
  pattern: Pattern, { tick, length, velocity }: { tick: number; length: number; velocity: number }, pitches: readonly number[],
): NoteEdit {
  const chosen = new Set<Note>()
  let { notes } = pattern as { notes: readonly Note[] }
  for (const pitch of pitches) {
    const edit = addNote({ ...pattern, notes: notes as Note[] }, [tick, length, pitch, velocity])
    notes = edit.notes
    for (const note of edit.chosen) chosen.add(note)
  }
  return { notes, chosen }
}

/**
 * Nächste Umkehrung jedes gewählten Akkords: Nach oben wandert der tiefste Ton über den höchsten, nach unten umgekehrt.
 * Einzelne Töne und Akkorde, die an 0 oder 127 stoßen, bleiben, wie sie sind.
 */
export function turnChords(pattern: Pattern, chosen: NoteSet, direction: 1 | -1): NoteEdit {
  const moved = new Map<Note, number>()
  for (const chord of onsets(pickNotes(pattern, chosen))) {
    const [low, high] = span(chord, pitchOf)
    if (low === high) continue
    const from = direction > 0 ? low : high
    const to = direction > 0 ? raise(low, high) : low + high - raise(low, high)
    if (to < 0 || to > TOP_PITCH) continue
    for (const note of chord) if (note[2] === from) moved.set(note, to)
  }
  return replaceNotes(pattern, chosen, (n) => changeNote(n, n[0], n[1], moved.get(n) ?? n[2]))
}
