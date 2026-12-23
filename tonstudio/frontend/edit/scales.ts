// Tonleitern: welche Töne dazugehören, einrasten, in Leiterstufen verschieben. Reine Funktionen in der Form von noteList.ts.
import type { Note, Pattern } from "../types"
import { parseChord, pitchClass } from "./chordNames"
import { changeNote, pickNotes, pitchOf, replaceNotes, TOP_PITCH } from "./noteEdits"
import type { NoteEdit, NoteSet } from "./noteList"
import { whole } from "./parts"

/** Halbtöne über dem Grundton. Melodisch Moll steht in der Aufwärtsform. */
export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], harmonic: [0, 2, 3, 5, 7, 8, 11], melodic: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10],
  locrian: [0, 1, 3, 5, 6, 8, 10], pentatonic: [0, 2, 4, 7, 9], minor_pentatonic: [0, 3, 5, 7, 10], blues: [0, 3, 5, 6, 7, 10],
} as const satisfies Record<string, readonly number[]>
export type ScaleKind = keyof typeof SCALES
export const SCALE_KINDS = Object.keys(SCALES) as ScaleKind[]

export interface Scale {
  /** Tonklasse 0–11, 0 = C */
  root: number
  kind: ScaleKind
}

/** Tonleiter zur Tonart des Songs („D minor“, auch „Dm“ oder „D-Moll“). `null`: keine oder eine unbekannte. */
export function scaleOf(tonality: string | null): Scale | null {
  const tonic = tonality === null ? null : parseChord(tonality)
  if (!tonic || tonic.bass !== null || (tonic.quality !== "" && tonic.quality !== "m")) return null
  return { root: pitchClass(tonic.root), kind: tonic.quality === "m" ? "minor" : "major" }
}

export const inScale = ({ root, kind }: Scale, pitch: number): boolean =>
  (SCALES[kind] as readonly number[]).includes((((pitch - root) % 12) + 12) % 12)

/** Alle Leitertöne von 0 bis 127, aufsteigend */
export function scalePitches(scale: Scale): number[] {
  return Array.from({ length: TOP_PITCH + 1 }, (_, pitch) => pitch).filter((pitch) => inScale(scale, pitch))
}

/** Nächster Leiterton. Liegen zwei gleich nah, gilt der tiefere. */
export function snapPitch(scale: Scale, pitch: number): number {
  for (let off = 0; off < 12; off++) {
    if (pitch - off >= 0 && inScale(scale, pitch - off)) return pitch - off
    if (pitch + off <= TOP_PITCH && inScale(scale, pitch + off)) return pitch + off
  }
  return pitch
}

/** Rückt jede gewählte Note auf den nächsten Leiterton. Fallen dabei zwei aufeinander, bleiben beide erhalten. */
export function snapToScale(pattern: Pattern, chosen: NoteSet, scale: Scale): NoteEdit {
  return replaceNotes(pattern, chosen, (n) => changeNote(n, n[0], n[1], snapPitch(scale, n[2])))
}

/** So viele Leiterstufen liegen zwischen zwei Tonhöhen, nach unten negativ. Passt zu `moveInScale`. */
export function scaleSteps(scale: Scale, from: number, to: number): number {
  const [low, high] = to > from ? [from + 1, to] : [to, from - 1]
  const between = scalePitches(scale).filter((p) => p >= low && p <= high).length
  return to < from ? 0 - between : between
}

/**
 * Verschiebt um Leiterstufen: Eine Melodie bleibt so in der Tonart. Ein leiterfremder Ton geht mit der ersten Stufe auf
 * den nächsten Leiterton in dieser Richtung. Stößt einer an 0 oder 127, halten alle an.
 */
export function moveInScale(pattern: Pattern, chosen: NoteSet, scale: Scale, steps: number): NoteEdit {
  const pitches = scalePitches(scale)
  const wanted = whole(steps)
  /** Stufe einer Tonhöhe, bei leiterfremden die des Nachbarn entgegen der Richtung */
  const degree = (pitch: number) => {
    const above = pitches.findIndex((p) => p >= pitch)
    const next = above < 0 ? pitches.length : above
    return pitches[next] === pitch || wanted < 0 ? next : next - 1
  }
  const degrees = new Map<number, number>()
  for (const note of pickNotes(pattern, chosen)) if (!degrees.has(note[2])) degrees.set(note[2], degree(note[2]))
  let by = wanted
  for (const d of degrees.values()) by = wanted < 0 ? Math.max(by, -d) : Math.min(by, pitches.length - 1 - d)
  return replaceNotes(pattern, chosen, (n: Note) => (by === 0 ? n : changeNote(n, n[0], n[1], pitches[degrees.get(pitchOf(n))! + by])))
}
