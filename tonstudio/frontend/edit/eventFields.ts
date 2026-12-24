// Ein Ereignis eines Patterns, Note oder Regler, einheitlich beschrieben: welche Felder es hat, was erlaubt ist, lesen und
// ändern. Reine Funktionen für Listen- und Logical-Editor. Gemeint ist immer das Objekt selbst, wie in noteList.ts.
import type { MidiEvent, Note, NoteExtra } from "../types"
import { MAX_TICK } from "./limits"

export type SongEvent = Note | MidiEvent
export const EVENT_KINDS = ["note", "cc", "bend", "program", "pressure"] as const
export type EventKind = (typeof EVENT_KINDS)[number]

/** `number`: Tonhöhe oder Reglernummer. `value`: Anschlag oder Wert, beim Tonhöhenrad um 0. `p`, `r`, `s` wie in `NoteExtra` */
export const EVENT_FIELDS = ["tick", "number", "value", "length", "p", "r", "s"] as const
export type EventField = (typeof EVENT_FIELDS)[number]

/** Mitte des Tonhöhenrads im Song-Format */
export const BEND_CENTER = 8192
const EXTRA_START = { p: 1, r: 1, s: 0 } as const

export const isNoteEvent = (x: SongEvent): x is Note => typeof x[1] === "number"
export const kindOf = (x: SongEvent): EventKind => (isNoteEvent(x) ? "note" : x[1])

/** Wert eines Felds, `null`: Dieses Ereignis hat es nicht. */
export function readField(x: SongEvent, field: EventField): number | null {
  if (field === "tick") return x[0]
  if (isNoteEvent(x)) {
    if (field === "length") return x[1]
    if (field === "number") return x[2]
    if (field === "value") return x[3]
    return x[4]?.[field] ?? EXTRA_START[field]
  }
  if (field === "number") return x[1] === "cc" ? x[2] : null
  if (field !== "value") return null
  return x[1] === "cc" ? x[3] : x[1] === "bend" ? x[2] - BEND_CENTER : x[2]
}

/** Kleinster und größter Wert nach dem Song-Format, `null`: Dieses Ereignis hat das Feld nicht. */
export function fieldRange(x: SongEvent, field: EventField): readonly [min: number, max: number] | null {
  if (readField(x, field) === null) return null
  switch (field) {
    case "tick": return [0, MAX_TICK - (isNoteEvent(x) ? x[1] : 0)]
    case "length": return [1, MAX_TICK - x[0]]
    case "number": return [0, 127]
    case "value": return isNoteEvent(x) ? [1, 127] : x[1] === "bend" ? [-BEND_CENTER, BEND_CENTER - 1] : [0, 127]
    case "p": return [0, 1]
    case "r": return [1, 8]
    case "s": return [-MAX_TICK, MAX_TICK]
  }
}

/** Dasselbe Ereignis mit einem anderen Wert, auf das Erlaubte begrenzt. Ändert sich nichts, ist es dasselbe Objekt. */
export function writeField<T extends SongEvent>(x: T, field: EventField, value: number): T
export function writeField(x: SongEvent, field: EventField, value: number): SongEvent {
  const range = fieldRange(x, field)
  if (!range || !Number.isFinite(value)) return x
  const fitted = Math.min(range[1], Math.max(range[0], field === "p" ? Math.round(value * 1e4) / 1e4 : Math.round(value))) || 0          // nie −0
  if (fitted === readField(x, field)) return x
  if (isNoteEvent(x)) {
    if (field === "p" || field === "r" || field === "s") return withExtra(x, field, fitted)
    const copy: Note = [...x]
    copy[({ tick: 0, length: 1, number: 2, value: 3 } as const)[field]] = fitted
    return copy
  }
  if (x[1] === "cc") return [field === "tick" ? fitted : x[0], "cc", field === "number" ? fitted : x[2], field === "value" ? fitted : x[3]]
  const own = field === "value" ? fitted + (x[1] === "bend" ? BEND_CENTER : 0) : x[2]
  return [field === "tick" ? fitted : x[0], x[1], own]
}

/** Was in Grundstellung steht, fehlt im Zusatz, ein leerer Zusatz fehlt ganz. */
function withExtra(note: Note, field: keyof NoteExtra, value: number): Note {
  const all = { ...EXTRA_START, ...note[4], [field]: value }
  const extra: NoteExtra = { ...(all.p !== 1 && { p: all.p }), ...(all.r !== 1 && { r: all.r }), ...(all.s !== 0 && { s: all.s }) }
  const [tick, length, pitch, velocity] = note
  return Object.keys(extra).length > 0 ? [tick, length, pitch, velocity, extra] : [tick, length, pitch, velocity]
}
