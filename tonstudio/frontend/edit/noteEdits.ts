// Noten zeichnen und bearbeiten, als reine Funktionen in der Form von noteList.ts. Die Reihenfolge der Notenliste hat
// keine Bedeutung: Geänderte Noten bleiben an ihrem Platz, neue kommen ans Ende. Gewählte Noten, die es im Pattern
// nicht (mehr) gibt, zählen nicht.
import type { Note, Pattern } from "../types"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"
import type { NoteEdit, NoteSet } from "./noteList"
import { clamp, whole } from "./parts"

export const TOP_PITCH = 127
const TOP_VELOCITY = 127

/** Weg einer Gruppe in Ticks und Halbtönen */
export interface NoteShift {
  ticks: number
  pitch: number
}

/** Pinselstrich. `from` ist der Anfang des ersten Rasterfelds, `to` darf auch links davon liegen. */
export interface BrushStroke {
  from: number
  to: number
  pitch: number
  /** Abstand der Noten */
  step: number
  length: number
  velocity: number
}

export const noteEnd = (note: Note) => note[0] + note[1]

/** Die gewählten Noten, die wirklich im Pattern stehen */
export const pickNotes = (pattern: Pattern, chosen: NoteSet): Note[] =>
  (chosen.size === 0 ? [] : pattern.notes.filter((n) => chosen.has(n)))

/** Dieselbe Note mit anderen Werten. Zusätze bleiben. Ändert sich nichts, ist es dasselbe Objekt. */
export function changeNote(note: Note, tick: number, duration: number, pitch: number): Note {
  if (note[0] === tick && note[1] === duration && note[2] === pitch) return note
  const copy: Note = [...note]
  copy[0] = tick
  copy[1] = duration
  copy[2] = pitch
  return copy
}

/** Ersetzt jede gewählte Note durch keine, eine oder mehrere. Das Ergebnis ist danach ausgewählt. */
export function replaceNotes(pattern: Pattern, chosen: NoteSet, edit: (note: Note) => Note | readonly Note[]): NoteEdit {
  const notes: Note[] = []
  const next = new Set<Note>()
  let changed = false
  for (const note of pattern.notes) {
    if (!chosen.has(note)) {
      notes.push(note)
      continue
    }
    const result = edit(note)
    if (result === note) {
      notes.push(note)
      next.add(note)
      continue
    }
    changed = true
    for (const n of isNote(result) ? [result] : result) {
      notes.push(n)
      next.add(n)
    }
  }
  if (changed) return { notes, chosen: next }
  return { notes: pattern.notes, chosen: next.size === chosen.size ? chosen : next }
}
const isNote = (value: Note | readonly Note[]): value is Note => typeof value[0] === "number"

const unchanged = (pattern: Pattern, chosen: NoteSet): NoteEdit => replaceNotes(pattern, chosen, (n) => n)

/** Kleinster und größter Wert. Ohne `Math.min(...)`: Das bricht bei sehr vielen Noten ab. */
export function span(notes: readonly Note[], value: (note: Note) => number): [min: number, max: number] {
  let low = Infinity
  let high = -Infinity
  for (const note of notes) {
    const v = value(note)
    if (v < low) low = v
    if (v > high) high = v
  }
  return [low, high]
}
export const tickOf = (note: Note) => note[0]
export const pitchOf = (note: Note) => note[2]

/** Liegen zwei Noten aufeinander, gewinnt die längere, bei gleicher Länge die lautere, sonst die erste. */
export const outweighs = (a: Note, b: Note) => a[1] > b[1] || (a[1] === b[1] && a[3] > b[3])

/**
 * Setzt eine Note. Außerhalb von Pattern oder Tonumfang geschieht nichts. Beginnt dort schon derselbe Ton, bleibt er
 * und ist danach ausgewählt: Zwei Noten aufeinander sähe niemand.
 */
export function addNote(pattern: Pattern, note: Note): NoteEdit {
  if (![note[0], note[1], note[2], note[3]].every(Number.isFinite)) return unchanged(pattern, new Set())
  const [tick, pitch] = [whole(note[0]) || 0, whole(note[2]) || 0]      // nie −0
  if (tick < 0 || tick >= pattern.length || pitch < 0 || pitch > TOP_PITCH) return unchanged(pattern, new Set())
  const there = pattern.notes.find((n) => n[0] === tick && n[2] === pitch)
  if (there) return { notes: pattern.notes, chosen: new Set([there]) }
  const added: Note = [...note]
  added[0] = tick
  added[1] = clamp(whole(note[1]), 1, MAX_TICK - tick)
  added[2] = pitch
  added[3] = clamp(whole(note[3]), 1, TOP_VELOCITY)
  return { notes: [...pattern.notes, added], chosen: new Set([added]) }
}

/** Löscht die gewählten Noten. Danach ist nichts ausgewählt. */
export const eraseNotes = (pattern: Pattern, chosen: NoteSet): NoteEdit => replaceNotes(pattern, chosen, () => [])

/**
 * Verschiebt Noten in Zeit und Tonhöhe. Stößt eine an den Rand, halten in dieser Richtung alle an. `copy`: Die alten
 * bleiben liegen, ausgewählt sind die Kopien. Ohne Weg entsteht keine Kopie, sie läge unsichtbar auf dem Original.
 */
export function moveNotes(pattern: Pattern, chosen: NoteSet, by: NoteShift, copy = false): NoteEdit {
  const group = pickNotes(pattern, chosen)
  if (group.length === 0) return unchanged(pattern, chosen)
  const [first, last] = span(group, tickOf)
  const [low, high] = span(group, pitchOf)
  const ticks = clamp(whole(by.ticks), -first, Math.max(0, pattern.length - 1 - last))
  const pitch = clamp(whole(by.pitch), -low, TOP_PITCH - high)
  if (ticks === 0 && pitch === 0) return unchanged(pattern, chosen)
  const moved = (n: Note) => changeNote(n, n[0] + ticks, n[1], n[2] + pitch)
  if (!copy) return replaceNotes(pattern, chosen, moved)
  const copies = group.map(moved)
  return { notes: pattern.notes.concat(copies), chosen: new Set(copies) }
}

/**
 * Zieht Anfang oder Ende um `ticks`. Alle ändern sich um dasselbe Maß: Die kürzeste Note hält die Gruppe bei `least` an,
 * am Anfang zusätzlich der Pattern-Rand. Über das Pattern-Ende hinaus klingen darf eine Note.
 */
export function resizeNotes(pattern: Pattern, chosen: NoteSet, ticks: number, edge: "start" | "end", least = 1): NoteEdit {
  const group = pickNotes(pattern, chosen)
  if (group.length === 0) return unchanged(pattern, chosen)
  const [shortest] = span(group, (n) => n[1])
  const room = Math.max(0, shortest - Math.max(1, whole(least)))
  if (edge === "end") {
    const by = clamp(whole(ticks), -room, Math.max(0, MAX_TICK - span(group, noteEnd)[1]))
    return replaceNotes(pattern, chosen, (n) => changeNote(n, n[0], n[1] + by, n[2]))
  }
  const [first, last] = span(group, tickOf)
  const by = clamp(whole(ticks), -first, Math.min(room, Math.max(0, pattern.length - 1 - last)))
  return replaceNotes(pattern, chosen, (n) => changeNote(n, n[0] + by, n[1] - by, n[2]))
}

/** Teilt alle gewählten Noten, in denen `tick` liegt. Beide Hälften behalten Anschlag und Zusätze und sind ausgewählt. */
export function splitNotes(pattern: Pattern, chosen: NoteSet, tick: number): NoteEdit {
  const at = whole(tick)
  // Hinter dem Pattern-Ende kann keine Note beginnen, auch wenn dort noch eine ausklingt.
  if (at >= pattern.length) return unchanged(pattern, chosen)
  return replaceNotes(pattern, chosen, (n) => (at <= n[0] || at >= noteEnd(n) ? n
    : [changeNote(n, n[0], at - n[0], n[2]), changeNote(n, at, noteEnd(n) - at, n[2])]))
}

/**
 * Klebt die gewählten Noten je Tonhöhe zu einer zusammen, auch über Lücken und nicht gewählte Noten hinweg. Sie reicht
 * vom ersten Anfang bis zum letzten Ende. Anschlag und Zusätze kommen von der ersten Note.
 */
export function glueNotes(pattern: Pattern, chosen: NoteSet): NoteEdit {
  const glued = new Map<number, { first: Note; end: number }>()
  for (const note of pickNotes(pattern, chosen)) {
    const known = glued.get(note[2])
    if (!known) {
      glued.set(note[2], { first: note, end: noteEnd(note) })
      continue
    }
    known.end = Math.max(known.end, noteEnd(note))
    if (note[0] < known.first[0] || (note[0] === known.first[0] && outweighs(note, known.first))) known.first = note
  }
  return replaceNotes(pattern, chosen, (n) => {
    const { first, end } = glued.get(n[2])!
    return n === first ? changeNote(n, n[0], end - n[0], n[2]) : []
  })
}

/**
 * Malt eine Tonfolge im Abstand `step`: jedes Rasterfeld, das der Strich berührt, mindestens das erste. Felder außerhalb
 * des Patterns fallen weg. Beginnt an einer Stelle schon derselbe Ton, bleibt er. Ausgewählt sind nur die neuen Noten.
 */
export function brushNotes(pattern: Pattern, stroke: BrushStroke): NoteEdit {
  const none = unchanged(pattern, new Set())
  if (![stroke.from, stroke.to, stroke.pitch, stroke.step, stroke.length, stroke.velocity].every(Number.isFinite)) return none
  const [from, to, pitch] = [whole(stroke.from), whole(stroke.to), whole(stroke.pitch) || 0]
  if (pitch < 0 || pitch > TOP_PITCH) return none
  const step = Math.max(1, whole(stroke.step))
  // Felder zählen ab `from`: nach rechts, solange sie vor `to` beginnen, nach links, solange sie nach `to` enden.
  const low = Math.max(Math.min(0, Math.floor((to - from) / step)), Math.ceil(-from / step))
  const high = Math.min(Math.max(0, Math.ceil((to - from) / step) - 1), Math.floor((pattern.length - 1 - from) / step))
  // Vor dem Anlegen geprüft: Ein winziges Raster über ein riesiges Pattern hielte sonst den Browser an.
  if (high - low >= LIMITS.notes) throw new EditError("notes", LIMITS.notes)
  const taken = new Set<number>()
  for (const n of pattern.notes) if (n[2] === pitch) taken.add(n[0])
  const added: Note[] = []
  for (let field = low; field <= high; field++) {
    const tick = from + field * step
    if (!taken.has(tick)) {
      added.push([tick, clamp(whole(stroke.length), 1, MAX_TICK - tick), pitch, clamp(whole(stroke.velocity), 1, TOP_VELOCITY)])
    }
  }
  return added.length === 0 ? none : { notes: pattern.notes.concat(added), chosen: new Set(added) }
}
