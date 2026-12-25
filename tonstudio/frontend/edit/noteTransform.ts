// Gewählte Noten umrechnen: Tonhöhe, Richtung, Längen, Doppelte. Reine Funktionen, Regeln wie in noteEdits.ts.
import type { Note, Pattern } from "../types"
import { MAX_TICK } from "./limits"
import { changeNote, moveNotes, noteEnd, outweighs, pickNotes, pitchOf, replaceNotes, span, TOP_PITCH } from "./noteEdits"
import type { NoteEdit, NoteSet, NoteTool } from "./noteList"
import { clamp, whole } from "./parts"

/**
 * Noten, die so dicht nacheinander beginnen, sind beim Legato ein Akkord. Eingespielte Akkorde liegen nie genau
 * übereinander und würden sonst zu Stummeln. Kürzer als 1/64-Triolen (20 Ticks), schnelle Läufe bleiben also Läufe.
 */
export const CHORD_TICKS = 20

/** Verschiebt um Halbtöne. Stößt ein Ton an 0 oder 127, halten alle an: Die Abstände bleiben. */
export const transposeNotes = (pattern: Pattern, chosen: NoteSet, semitones: number): NoteEdit =>
  moveNotes(pattern, chosen, { ticks: 0, pitch: semitones })

/** Kehrt die Tonhöhen um: Der höchste Ton wird der tiefste und umgekehrt. Der Umfang bleibt derselbe. */
export const invertNotes: NoteTool = (pattern, chosen) => {
  const [low, high] = span(pickNotes(pattern, chosen), pitchOf)
  return replaceNotes(pattern, chosen, (n) => changeNote(n, n[0], n[1], clamp(low + high - n[2], 0, TOP_PITCH)))
}

/**
 * Spiegelt in der Zeit: Was zuletzt endet, beginnt zuerst, die Längen bleiben. Klingt eine Note über das Pattern
 * hinaus, zählt sie nur bis zu dessen Ende. Sonst begännen andere hinter dem Pattern und wären verloren.
 */
export const mirrorNotes: NoteTool = (pattern, chosen) => {
  const endInside = (n: Note) => Math.min(noteEnd(n), pattern.length)
  let first = Infinity
  let end = 0
  for (const n of pickNotes(pattern, chosen)) {
    first = Math.min(first, n[0])
    end = Math.max(end, endInside(n))
  }
  return replaceNotes(pattern, chosen, (n) => changeNote(n, first + end - endInside(n), n[1], n[2]))
}

/**
 * Zieht oder kürzt jede Note bis zum Anfang der nächsten gewählten. Töne eines Akkords enden gemeinsam. Die letzte Note
 * (der letzte Akkord) bleibt unverändert.
 */
export const legatoNotes: NoteTool = (pattern, chosen) => {
  const next = nextChords(Array.from(pickNotes(pattern, chosen), (n) => n[0]))
  return replaceNotes(pattern, chosen, (n) => changeNote(n, n[0], (next.get(n[0]) ?? noteEnd(n)) - n[0], n[2]))
}

/** Anfang einer Note → Anfang des nächsten Akkords. Der letzte Akkord fehlt. */
export function nextChords(ticks: readonly number[]): Map<number, number> {
  const starts = Float64Array.from(ticks).sort()
  const next = new Map<number, number>()
  let chord = 0
  for (let i = 1; i < starts.length; i++) {
    if (starts[i] - starts[chord] < CHORD_TICKS) continue
    while (chord < i) next.set(starts[chord++], starts[i])
  }
  return next
}

/** Gibt allen dieselbe Länge, mindestens 1 Tick. */
export function equalLengths(pattern: Pattern, chosen: NoteSet, length: number): NoteEdit {
  const same = whole(length)
  return replaceNotes(pattern, chosen, (n) => (Number.isFinite(length) ? changeNote(n, n[0], clamp(same, 1, MAX_TICK - n[0]), n[2]) : n))
}

/**
 * Entfernt gewählte Noten, die mit einer anderen gewählten gleich beginnen und gleich hoch sind. Es bleibt die längere,
 * bei gleicher Länge die lautere, unverändert mit ihrem Anschlag und Zusatz.
 */
export const removeDoubles: NoteTool = (pattern, chosen) => {
  const key = (n: Note) => n[0] * (TOP_PITCH + 1) + n[2]
  const best = new Map<number, Note>()
  for (const n of pickNotes(pattern, chosen)) {
    const known = best.get(key(n))
    if (!known || outweighs(n, known)) best.set(key(n), n)
  }
  return replaceNotes(pattern, chosen, (n) => (best.get(key(n)) === n ? n : []))
}
