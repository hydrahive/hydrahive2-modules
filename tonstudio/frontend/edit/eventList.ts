// Alle Ereignisse eines Patterns als eine Liste, und was sich daran ändern lässt. Reine Funktionen. Wiedergefunden wird ein
// Ereignis über sein Objekt: So sind auch zwei gleiche verschieden. Unveränderte Teile behalten ihre Objekte.
import type { MidiEvent, Note, Pattern, Song } from "../types"
import { isNoteEvent, kindOf, writeField, type EventField, type SongEvent } from "./eventFields"
import { withinLimits } from "./limits"

export type EventChoice = ReadonlySet<SongEvent>

export interface EventEdit {
  /** Dasselbe Objekt, wenn sich nichts geändert hat */
  pattern: Pattern
  /** Alt → neu für alles, was sich geändert hat, `null`: gelöscht */
  changed: ReadonlyMap<SongEvent, SongEvent | null>
}

const orders = new WeakMap<Pattern, readonly SongEvent[]>()
/**
 * Nach Zeit. Auf demselben Tick stehen Regler vor Noten, wie bei der Wiedergabe, sonst gilt die Reihenfolge im Pattern: Bei
 * Reglern entscheidet sie, welcher Wert bleibt.
 */
export function orderedEvents(pattern: Pattern): readonly SongEvent[] {
  let list = orders.get(pattern)
  if (!list) orders.set(pattern, list = [...pattern.events, ...pattern.notes].sort((a, b) => a[0] - b[0]))
  return list
}

const indexes = new WeakMap<readonly SongEvent[], ReadonlyMap<SongEvent, number>>()
/** Platz jedes Ereignisses in einer Liste, einmal je Liste gerechnet */
export function indexIn(list: readonly SongEvent[]): ReadonlyMap<SongEvent, number> {
  let index = indexes.get(list)
  if (!index) indexes.set(list, index = new Map(list.map((x, i) => [x, i])))
  return index
}

/** Ersetzt jedes gewählte Ereignis, `null` löscht es. Was es im Pattern nicht gibt, zählt nicht. */
export function editEvents(pattern: Pattern, chosen: EventChoice, edit: (x: SongEvent) => SongEvent | null): EventEdit {
  const changed = new Map<SongEvent, SongEvent | null>()
  function run<T extends SongEvent>(all: T[]): T[] {
    let same = true
    const out: T[] = []
    for (const x of all) {
      const next = chosen.has(x) ? edit(x) as T | null : x
      if (next !== x) { same = false; changed.set(x, next) }
      if (next !== null) out.push(next)
    }
    return same ? all : out
  }
  const notes = run<Note>(pattern.notes), events = run<MidiEvent>(pattern.events)
  return { pattern: changed.size === 0 ? pattern : { ...pattern, notes, events }, changed }
}

export const deleteEvents = (pattern: Pattern, chosen: EventChoice): EventEdit => editEvents(pattern, chosen, () => null)

/** Gibt allen gewählten denselben Wert. Wer das Feld nicht hat, bleibt, wie er ist. */
export const setField = (pattern: Pattern, chosen: EventChoice, field: EventField, value: number): EventEdit =>
  editEvents(pattern, chosen, (x) => writeField(x, field, value))

/** Verschiebt alle gewählten um denselben Weg. Stößt eines an den Rand des Patterns, halten alle an. */
export function shiftEvents(pattern: Pattern, chosen: EventChoice, ticks: number): EventEdit {
  let first = Infinity, last = -Infinity
  for (const x of orderedEvents(pattern)) if (chosen.has(x)) { first = Math.min(first, x[0]); last = Math.max(last, x[0]) }
  if (last < 0 || !Number.isFinite(ticks)) return { pattern, changed: new Map() }
  const by = Math.max(-first, Math.min(Math.max(0, pattern.length - 1 - last), Math.round(ticks)))
  return editEvents(pattern, chosen, (x) => writeField(x, "tick", x[0] + by))
}

/**
 * Fügt ein Ereignis hinzu. `added` steht danach im Pattern. Beginnt dort schon derselbe Ton, ist es dieser: Zwei Noten
 * aufeinander sähe in der Pianorolle niemand. `null`: Die Stelle liegt außerhalb des Patterns.
 */
export function addEvent(pattern: Pattern, x: SongEvent): { pattern: Pattern; added: SongEvent } | null {
  if (!Number.isInteger(x[0]) || x[0] < 0 || x[0] >= pattern.length) return null
  if (!isNoteEvent(x)) return { pattern: { ...pattern, events: [...pattern.events, x] }, added: x }
  const there = pattern.notes.find((n) => n[0] === x[0] && n[2] === x[2])
  return there ? { pattern, added: there } : { pattern: { ...pattern, notes: [...pattern.notes, x] }, added: x }
}

/** Setzt das Pattern ein. Alle Geister-Kopien ändern sich mit. Zu viele Ereignisse: `EditError` */
export function withPattern(song: Song, id: string, pattern: Pattern): Song {
  return song.patterns[id] === undefined || song.patterns[id] === pattern ? song : withinLimits({ ...song, patterns: { ...song.patterns, [id]: pattern } })
}

/** Nur Ereignisse derselben Art: Ein Anschlag ist kein Reglerwert. */
export const sameKind = (chosen: EventChoice, x: SongEvent): EventChoice => new Set([...chosen].filter((y) => kindOf(y) === kindOf(x)))
