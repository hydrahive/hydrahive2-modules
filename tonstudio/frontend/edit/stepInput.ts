// Schritt-Eingabe: Töne nacheinander ohne laufende Wiedergabe setzen. Reine Funktionen in der Form von noteList.ts,
// dazu die Schreibstelle.
//
// - Am Pattern-Ende hält die Eingabe an (`full`). Passt der letzte Schritt nicht mehr ganz hinein, wird er gekürzt:
//   Das Pattern wird nie still länger, und nichts klingt in die nächste Runde.
// - Beginnt an der Schreibstelle schon derselbe Ton, gilt danach der neue Anschlag und die neue Länge. Sein Zusatz
//   bleibt. Andere Noten an der Stelle bleiben liegen, so lassen sich Akkorde nachträglich füllen.
// - Zurück macht genau eine Eingabe rückgängig, auch Pause und Bindebogen. Überschriebene Noten kommen wieder.
// - Was inzwischen anders bearbeitet wurde (auch durch Rückgängig), gehört nicht mehr zur Eingabe und bleibt unberührt.
// - Ausgewählt sind immer die Töne der letzten Eingabe. Nach einer Pause ist das nichts.
import type { Note, Pattern } from "../types"
import { TOP_PITCH } from "./noteEdits"
import type { NoteEdit, NoteSet } from "./noteList"
import { clamp, whole } from "./parts"

/** Eine Note der Eingabe und was vorher an ihrer Stelle lag */
interface StepChange {
  before: readonly Note[]
  after: Note
}

interface StepEntry {
  /** Schreibstelle vor der Eingabe */
  tick: number
  /** Leer: Pause */
  changes: readonly StepChange[]
}

/** Schreibstelle und Verlauf. Wer an eine andere Stelle klickt, beginnt mit `stepCursor` neu. */
export interface StepCursor {
  readonly tick: number
  readonly entries: readonly StepEntry[]
}

export interface StepEdit extends NoteEdit {
  cursor: StepCursor
  /** `false`: Die Eingabe passte nicht und hat nichts geändert, auch nicht die Schreibstelle. */
  accepted: boolean
  /** Das Pattern-Ende ist erreicht. Weiter geht es nur mit `stepBack` oder an einer anderen Stelle. */
  full: boolean
}

export interface StepNotes {
  /** Gleichzeitig gespielte Tonhöhen */
  pitches: readonly number[]
  /** Schrittlänge in Ticks, zugleich die Länge der Noten */
  step: number
  velocity: number
}

export const stepCursor = (tick: number): StepCursor => ({ tick: Math.max(0, whole(tick)), entries: [] })

/** Ergebnis mit den Tönen der letzten Eingabe als Auswahl */
function result(pattern: Pattern, notes: readonly Note[], cursor: StepCursor, accepted = true): StepEdit {
  const last = cursor.entries[cursor.entries.length - 1]
  const own = new Set(last?.changes.map((c) => c.after))
  const chosen: NoteSet = own.size === 0 ? own : new Set(notes.filter((n) => own.has(n)))
  return { notes, chosen, cursor, accepted, full: cursor.tick >= pattern.length }
}
const refused = (pattern: Pattern, cursor: StepCursor) => result(pattern, pattern.notes, cursor, false)

/** Stelle nach einem Schritt, höchstens das Pattern-Ende. `undefined`: Es passt keiner mehr. */
function nextTick(pattern: Pattern, cursor: StepCursor, step: number): number | undefined {
  if (!Number.isFinite(step) || cursor.tick >= pattern.length) return undefined
  return Math.min(pattern.length, cursor.tick + Math.max(1, whole(step)))
}

/** Nimmt Noten heraus und hängt andere an. Bleibt alles gleich, ist es dieselbe Liste. */
function exchange(pattern: Pattern, out: readonly Note[], into: readonly Note[]): readonly Note[] {
  const [gone, added] = [new Set(out), new Set(into)]
  if (gone.size === added.size && out.every((n) => added.has(n))) return pattern.notes
  return pattern.notes.filter((n) => !gone.has(n)).concat(into)
}

const advance = (cursor: StepCursor, tick: number, changes: readonly StepChange[]): StepCursor =>
  ({ tick, entries: [...cursor.entries, { tick: cursor.tick, changes }] })

/** Setzt einen Ton oder Akkord und geht einen Schritt weiter. Tonhöhen außerhalb 0–127 fallen weg. */
export function stepNotes(pattern: Pattern, cursor: StepCursor, { pitches, step, velocity }: StepNotes): StepEdit {
  const tick = nextTick(pattern, cursor, step)
  const wanted = new Set(pitches.filter(Number.isFinite).map((p) => whole(p) || 0).filter((p) => p >= 0 && p <= TOP_PITCH))
  if (tick === undefined || wanted.size === 0 || !Number.isFinite(velocity)) return refused(pattern, cursor)
  const [duration, loud] = [tick - cursor.tick, clamp(whole(velocity), 1, 127)]
  const there = pattern.notes.filter((n) => n[0] === cursor.tick && wanted.has(n[2]))
  const changes = [...wanted].map((pitch): StepChange => {
    const before = there.filter((n) => n[2] === pitch)
    const [old] = before
    if (!old) return { before, after: [cursor.tick, duration, pitch, loud] }
    if (old[1] === duration && old[3] === loud) return { before, after: old }
    const after: Note = [...old]
    after[1] = duration
    after[3] = loud
    return { before, after }
  })
  return result(pattern, exchange(pattern, there, changes.map((c) => c.after)), advance(cursor, tick, changes))
}

/** Pause: nur die Schreibstelle geht weiter. Vorhandene Noten bleiben. */
export function stepRest(pattern: Pattern, cursor: StepCursor, step: number): StepEdit {
  const tick = nextTick(pattern, cursor, step)
  return tick === undefined ? refused(pattern, cursor) : result(pattern, pattern.notes, advance(cursor, tick, []))
}

/**
 * Bindebogen: Die Töne der letzten Eingabe klingen einen Schritt länger. Nach einer Pause oder ganz am Anfang gibt es
 * nichts zu verlängern, dann geschieht nichts.
 */
export function stepTie(pattern: Pattern, cursor: StepCursor, step: number): StepEdit {
  const tick = nextTick(pattern, cursor, step)
  const { chosen: held } = result(pattern, pattern.notes, cursor)
  if (tick === undefined || held.size === 0 || [...held].some((n) => n[0] >= tick)) return refused(pattern, cursor)
  const changes = [...held].map((note): StepChange => {
    const after: Note = [...note]
    after[1] = tick - note[0]
    return { before: [note], after }
  })
  return result(pattern, exchange(pattern, [...held], changes.map((c) => c.after)), advance(cursor, tick, changes))
}

/** Einen Schritt zurück: Die letzte Eingabe verschwindet. Ohne Eingabe geschieht nichts. */
export function stepBack(pattern: Pattern, cursor: StepCursor): StepEdit {
  const last = cursor.entries[cursor.entries.length - 1]
  if (!last) return refused(pattern, cursor)
  const own = new Set(last.changes.map((c) => c.after))
  const present = new Set(own.size === 0 ? [] : pattern.notes.filter((n) => own.has(n)))
  const undone = last.changes.filter((c) => present.has(c.after))
  const notes = exchange(pattern, undone.map((c) => c.after), undone.flatMap((c) => c.before))
  return result(pattern, notes, { tick: last.tick, entries: cursor.entries.slice(0, -1) })
}
