// Wendet eine Regel auf ein Pattern an. Reine Funktion: Vorschau und Anwenden rechnen dasselbe, auch beim Zufall. Alles bleibt in
// den Grenzen des Song-Formats und im Pattern, Unverändertes behält sein Objekt.
import { seededRandom } from "../core/random"
import type { MidiEvent, Note, Pattern } from "../types"
import { isNoteEvent, readField, writeField, type SongEvent } from "./eventFields"
import { editEvents, type EventEdit } from "./eventList"
import { barOf, findHits, type RulePlace } from "./logicalMatch"
import { eventField, type Action, type ActionField, type RuleBody } from "./logicalRule"

export interface RuleResult extends EventEdit {
  /** Treffer nach Zeit */
  hits: readonly SongEvent[]
  /** Neue Ereignisse aus „verdoppeln“ */
  added: readonly SongEvent[]
  /** Was von den Treffern im neuen Pattern steht, samt Kopien */
  selected: readonly SongEvent[]
  /** Noten, die wegfallen, weil an ihrer neuen Stelle schon derselbe Ton beginnt */
  merged: number
}

/** `from`: `null` bei Kopien. `now`: `null`, wenn gelöscht */
interface Slot {
  from: SongEvent | null
  now: SongEvent | null
}
type Live = Slot & { now: SongEvent }
const alive = (slots: readonly Slot[]): Live[] => slots.filter((s): s is Live => s.now !== null)

const read = (x: SongEvent, field: ActionField): number | null => { const own = eventField(x, field); return own && readField(x, own) }
function write(x: SongEvent, field: ActionField, value: number, length: number): SongEvent {
  const own = eventField(x, field)
  return own ? writeField(x, own, own === "tick" ? Math.min(length - 1, Math.max(0, value)) : value) : x
}

/** Führt eine Handlung aus. Liefert, wofür die nächste gilt. */
function perform(action: Action, slots: Live[], { length }: Pattern, { bars }: RulePlace): Slot[] {
  const each = (field: ActionField, next: (old: number, x: SongEvent) => number) => {
    for (const slot of slots) { const old = read(slot.now, field); if (old !== null) slot.now = write(slot.now, field, next(old, slot.now), length) }
  }
  switch (action.do) {
    case "select": break
    case "delete": for (const slot of slots as Slot[]) slot.now = null; break
    case "set": each(action.field, () => action.value); break
    case "add": each(action.field, (old) => old + action.value); break
    case "multiply": each(action.field, (old) => old * action.value); break
    case "random": {
      const random = seededRandom(action.seed), low = Math.min(action.min, action.max), wide = Math.abs(action.max - action.min)
      each(action.field, (old) => (action.relative ? old : 0) + low + random() * wide)
      break
    }
    case "ramp": {
      let first = Infinity, last = -Infinity
      for (const { now } of slots) if (read(now, action.field) !== null) { first = Math.min(first, now[0]); last = Math.max(last, now[0]) }
      each(action.field, (_, x) => action.start + (action.end - action.start) * (last > first ? (x[0] - first) / (last - first) : 0))
      break
    }
    case "quantize": each("tick", (old) => {
      const { start } = barOf(bars, old), at = Math.round((old - start) / action.step) * action.step + start
      // Hinter dem Ende wäre die Note weg: der letzte Rasterpunkt davor, und umgekehrt am Anfang.
      const inside = at >= length ? at - action.step : at < 0 ? at + action.step : at
      return inside >= 0 && inside < length ? inside : old
    }); break
    case "legato": {
      const starts = [...new Set(slots.filter((s) => isNoteEvent(s.now)).map((s) => s.now[0]))].sort((a, b) => a - b)
      const next = new Map(starts.map((tick, i) => [tick, starts[i + 1]]))
      each("length", (old, x) => { const until = next.get(x[0]); return until === undefined ? old : until - x[0] })
      break
    }
    case "copy": return slots.flatMap(({ now }): Slot[] => {
      const tick = now[0] + action.ticks, note = isNoteEvent(now), pitch = note ? now[2] + action.pitch : 0
      if (tick < 0 || tick >= length || pitch < 0 || pitch > 127 || (!note && action.ticks === 0)) return []
      return [{ from: null, now: writeField(note ? writeField([...now] as Note, "number", pitch) : [...now] as MidiEvent, "tick", tick) }]
    })
  }
  return slots
}

const spot = (n: Note) => n[0] * 128 + n[2]

/** Zwei gleiche Noten aufeinander sähe niemand: Wer seinen Platz behält, bleibt, danach gilt die Reihenfolge. */
function mergeNotes(pattern: Pattern, slots: readonly Slot[]): number {
  const moved = slots.filter((s) => s.now !== null && isNoteEvent(s.now) && (s.from === null || spot(s.from as Note) !== spot(s.now)))
  if (moved.length === 0) return 0
  const leaving = new Set<SongEvent | null>([...moved, ...slots.filter((s) => s.now === null)].map((s) => s.from))
  const taken = new Set(pattern.notes.filter((n) => !leaving.has(n)).map(spot))
  let lost = 0
  for (const slot of moved) {
    const at = spot(slot.now as Note)
    if (!taken.has(at)) { taken.add(at); continue }
    slot.now = null
    if (slot.from !== null) lost++
  }
  return lost
}

export function runRule(pattern: Pattern, rule: Pick<RuleBody, "match" | "groups" | "actions">, place: RulePlace): RuleResult {
  const hits = findHits(pattern, rule, place), slots: Slot[] = hits.map((x) => ({ from: x, now: x }))
  let turn: Slot[] = slots
  for (const action of rule.actions) {
    turn = perform(action, alive(turn), pattern, place)
    if (action.do === "copy") slots.push(...turn)
  }
  const merged = mergeNotes(pattern, slots)
  const next = new Map(slots.flatMap(({ from, now }): [SongEvent, SongEvent | null][] => (from && from !== now ? [[from, now]] : [])))
  const edit = editEvents(pattern, new Set(next.keys()), (x) => next.get(x)!)
  const added = alive(slots.filter((s) => s.from === null)).map((s) => s.now)
  const notes = added.filter(isNoteEvent), events = added.filter((x): x is MidiEvent => !isNoteEvent(x))
  const out = added.length === 0 ? edit.pattern
    : { ...edit.pattern, ...(notes.length > 0 && { notes: [...edit.pattern.notes, ...notes] }), ...(events.length > 0 && { events: [...edit.pattern.events, ...events] }) }
  return { pattern: out, changed: edit.changed, hits, added, selected: alive(slots).map((s) => s.now), merged }
}
