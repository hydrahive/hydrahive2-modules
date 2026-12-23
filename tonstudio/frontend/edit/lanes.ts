// Leisten unter der Pianorolle: Anschlag, Regler, Tonhöhenrad. Reine Funktionen in der Form aus noteList.ts.
//
// Regler halten ihren Wert, bis der nächste kommt. Daraus folgen die Regeln beim Zeichnen:
// - Hinter dem gezeichneten Bereich steht der Wert, der vorher dort galt. Setzt dort schon ein Ereignis der Leiste
//   einen Wert, genügt das.
// - Reicht der Bereich bis ans Pattern-Ende, gibt es dahinter keinen Platz mehr. Der gezeichnete Wert bleibt dann
//   stehen: Ein Ausblenden soll am Schluss nicht wieder laut werden. Zurückgestellt wird auf dem letzten Tick, wenn
//   sonst die nächste Runde verstellt wäre (`repeats`), und immer bei Pedalen: Sonst klänge alles danach weiter.
// - Der erste Wert im Pattern wird immer gespeichert, auch der Standardwert: Davor kann ein anderer Block stehen.
// - „Regler zurücksetzen“ (CC 121) mitten im Bereich bleibt, danach steht der gezeichnete Wert noch einmal.
// Neue Werte stehen hinter allem, was auf demselben Tick liegt. Fremde Ereignisse behalten Objekt und Reihenfolge.
import { CC_RESET, ORDERED, RESET_BY_121 } from "../core/chase"
import type { MidiEvent, Note, Pattern, Song } from "../types"
import { withinLimits } from "./limits"
import type { NoteEdit, NoteSet } from "./noteList"
import { DEFAULTS } from "./seamState"
import { cellsOf, type Cells, type Stroke } from "./stroke"

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

/** Neuer Anschlag je Note, `undefined` lässt sie stehen. Zusatz und unveränderte Objekte bleiben. */
function eachVelocity(pattern: Pattern, chosen: NoteSet, velocityOf: (note: Note) => number | undefined): NoteEdit {
  const kept = new Set<Note>()
  let same = true
  const notes = pattern.notes.map((note) => {
    const wanted = velocityOf(note)
    const velocity = wanted === undefined || Number.isNaN(wanted) ? note[3] : clamp(Math.round(wanted), 1, 127)
    let next = note
    if (velocity !== note[3]) {
      next = [...note] as Note
      next[3] = velocity
      same = false
    }
    if (chosen.has(note)) kept.add(next)
    return next
  })
  return { notes: same ? pattern.notes : notes, chosen: kept }
}

export function setVelocity(pattern: Pattern, chosen: NoteSet, velocity: number): NoteEdit {
  return eachVelocity(pattern, chosen, (note) => (chosen.has(note) ? velocity : undefined))
}

/** Alle um denselben Betrag. Stößt eine Note an 1 oder 127, halten alle an: Die Abstände bleiben. */
export function changeVelocity(pattern: Pattern, chosen: NoteSet, amount: number): NoteEdit {
  let [low, high] = [127, 1]
  for (const note of pattern.notes) {
    if (!chosen.has(note)) continue
    low = Math.min(low, note[3])
    high = Math.max(high, note[3])
  }
  const by = clamp(Math.round(amount) || 0, 1 - low, 127 - high)
  return eachVelocity(pattern, chosen, (note) => (chosen.has(note) ? note[3] + by : undefined))
}

/**
 * Anschlag nach einer gezogenen Form. Getroffen ist, was in einem ihrer Rasterfelder beginnt, ohne Auswahl (`null`)
 * jede Note, sonst nur gewählte.
 */
export function drawVelocity(
  pattern: Pattern, chosen: NoteSet | null, stroke: Stroke, { step = 1, origin = 0 }: { step?: number; origin?: number } = {},
): NoteEdit {
  const cells = cellsOf(stroke, step, origin)
  return eachVelocity(pattern, chosen ?? new Set(), (note) =>
    (cells && (chosen === null || chosen.has(note)) ? cells.values[cells.indexOf(note[0])] : undefined))
}

export type LaneKind = { type: "cc"; controller: number } | { type: "bend" } | { type: "pressure" }
export type EventSet = ReadonlySet<MidiEvent>

export interface LaneEdit {
  events: readonly MidiEvent[]
  /** Danach ausgewählt, jedes davon steht in `events` */
  chosen: EventSet
}

export interface LaneOptions {
  /** Stand der Leiste beim Eintritt ins Pattern, wenn vorher im Song schon etwas eingestellt wurde. Sonst der Standardwert. */
  before?: number
  /** Der Block ist länger als sein Pattern */
  repeats?: boolean
}

export const PEDAL = { type: "cc", controller: 64 } as const

/** Bankwahl, (N)RPN und Kanal-Befehle wirken nur in ihrer Reihenfolge und sind keine Leiste. */
export const isLane = (lane: LaneKind): boolean => lane.type !== "cc" || (!ORDERED.has(lane.controller) && lane.controller < 120)
/** Haltepedal und die übrigen Fußschalter: ab 64 gedrückt */
export const isSwitch = (lane: LaneKind): boolean => lane.type === "cc" && lane.controller >= 64 && lane.controller <= 69
export const highestValue = (lane: LaneKind): number => (lane.type === "bend" ? 16383 : 127)

const keyOf = (lane: LaneKind) => (lane.type === "cc" ? `cc${lane.controller}` : lane.type)
/** Grundstellung, solange nichts anderes eingestellt ist */
export const standardValue = (lane: LaneKind): number => DEFAULTS.get(keyOf(lane)) ?? 0
export const eventValue = (event: MidiEvent): number => (event[1] === "cc" ? event[3] : event[2])

/** Ganzzahlig und im Bereich der Leiste, bei Schaltern nur 0 oder 127 */
function fit(lane: LaneKind, value: number): number {
  if (isSwitch(lane)) return value >= 64 ? 127 : 0
  return clamp(Math.round(value), 0, highestValue(lane))
}

function eventOf(lane: LaneKind, tick: number, value: number): MidiEvent {
  return lane.type === "cc" ? [tick, "cc", lane.controller, value] : [tick, lane.type, value]
}

/** Gehört ein Ereignis zur Leiste (`own`), oder stellt es sie zurück (`resets`)? */
function matcher(lane: LaneKind) {
  const controller = lane.type === "cc" ? lane.controller : -1
  const valid = isLane(lane)
  const resettable = RESET_BY_121.includes(keyOf(lane))
  const own = (e: MidiEvent) => valid && e[1] === lane.type && (controller < 0 || e[2] === controller)
  const resets = (e: MidiEvent) => resettable && e[1] === "cc" && e[2] === CC_RESET
  return { own, resets, sets: (e: MidiEvent) => own(e) || resets(e) }
}

/** Nach Zeit, wie die Wiedergabe sie sortiert: Auf demselben Tick zählt die Reihenfolge der Liste. */
function inTime(events: readonly MidiEvent[]): readonly MidiEvent[] {
  for (let i = 1; i < events.length; i++) if (events[i][0] < events[i - 1][0]) return [...events].sort((a, b) => a[0] - b[0])
  return events
}

/** Ereignisse einer Leiste nach Zeit */
export function laneEvents(pattern: Pattern, lane: LaneKind): MidiEvent[] {
  return inTime(pattern.events).filter(matcher(lane).own)
}

/** Letzter im Pattern eingestellter Wert bis `tick` (einschließlich), sonst `undefined` */
function setBy(events: readonly MidiEvent[], lane: LaneKind, tick: number): number | undefined {
  const { own, resets } = matcher(lane)
  let value: number | undefined
  for (const e of events) {
    if (e[0] > tick) break
    if (own(e)) value = eventValue(e)
    else if (resets(e)) value = standardValue(lane)
  }
  return value
}

/** Wert einer Leiste an einer Stelle, nach allem, was genau dort liegt */
export function valueAt(pattern: Pattern, lane: LaneKind, tick: number, before = standardValue(lane)): number {
  return setBy(inTime(pattern.events), lane, tick) ?? before
}

/** Ersetzt die Leiste in `from … to - 1` durch die Werte der Felder. */
function replaceRange(pattern: Pattern, lane: LaneKind, from: number, to: number, cells: Cells, options: LaneOptions): LaneEdit {
  const unchanged = { events: pattern.events, chosen: new Set<MidiEvent>() }
  const { length } = pattern
  const start = Math.max(0, from)
  const end = Math.min(length, to)
  if (end <= start || !isLane(lane)) return unchanged
  const { own, resets, sets } = matcher(lane)
  const list = inTime(pattern.events)

  // `known` ist der Wert, der gerade sicher gilt. Vor dem ersten Ereignis des Patterns ist das keiner.
  const first = setBy(list, lane, start - 1)
  let known = first === undefined ? undefined : fit(lane, first)
  let previous = known
  const wanted: { tick: number; value: number; closing?: true }[] = []
  const want = (tick: number, value: number) => {
    previous = known
    if (value !== known) wanted.push({ tick, value })
    known = value
  }
  const resetTicks = [...new Set(list.filter((e) => resets(e) && e[0] >= start && e[0] < end).map((e) => e[0]))]
  let r = 0
  const until = cells.indexOf(end - 1)
  for (let k = cells.indexOf(start); k <= until; k++) {
    const value = fit(lane, cells.values[k])
    const tick = Math.max(start, cells.startOf(k))
    const next = k === until ? end : cells.startOf(k + 1)
    if (resetTicks[r] !== tick) want(tick, value)
    for (; resetTicks[r] < next; r++) {
      known = fit(lane, standardValue(lane))
      want(resetTicks[r], value)
    }
  }

  const stated = setBy(list, lane, Math.min(end, length - 1))
  const old = fit(lane, stated ?? options.before ?? standardValue(lane))
  if (end < length) {
    if (old !== known && !list.some((e) => e[0] === end && sets(e))) wanted.push({ tick: end, value: old, closing: true })
  } else if (isSwitch(lane) || (options.repeats && start > 0 && start < length - 1 && !list.some((e) => e[0] === 0 && sets(e)))) {
    if (wanted[wanted.length - 1]?.tick === length - 1) {
      wanted.pop()
      known = previous
    }
    if (old !== known && (stated ?? known) !== undefined) wanted.push({ tick: length - 1, value: old, closing: true })
  }

  const events: MidiEvent[] = []
  const chosen = new Set<MidiEvent>()
  let same = true
  let w = 0
  const place = (event: MidiEvent) => {
    events.push(event)
    if (!wanted[w].closing) chosen.add(event)
    w++
  }
  const insertBefore = (tick: number) => {
    while (w < wanted.length && wanted[w].tick < tick) {
      same = false
      place(eventOf(lane, wanted[w].tick, wanted[w].value))
    }
  }
  const lastOnTick = (i: number) => {
    for (let j = i + 1; j < list.length && list[j][0] === list[i][0]; j++) if (sets(list[j])) return false
    return true
  }
  list.forEach((e, i) => {
    insertBefore(e[0])
    if (e[0] < start || e[0] >= end || !own(e)) events.push(e)
    else if (wanted[w]?.tick === e[0] && wanted[w].value === eventValue(e) && lastOnTick(i)) place(e)
    else same = false
  })
  insertBefore(Infinity)
  return { events: same ? pattern.events : events, chosen }
}

/**
 * Zeichnet Punkt, freie Hand, Linie oder Kurve in eine Leiste. Ersetzt wird in ganzen Rasterfeldern, `origin` wie beim
 * Quantisieren. Ausgewählt sind danach die gezeichneten Werte.
 */
export function drawLane(
  pattern: Pattern, lane: LaneKind, stroke: Stroke, options: LaneOptions & { step: number; origin?: number },
): LaneEdit {
  const cells = cellsOf(stroke, options.step, options.origin)
  if (!cells) return { events: pattern.events, chosen: new Set() }
  return replaceRange(pattern, lane, cells.startOf(0), cells.startOf(cells.values.length), cells, options)
}

/** Pedal drücken von `from` bis vor `to`, mit `down: false` loslassen. Überlappt es ein gedrücktes, wird eins daraus. */
export function drawPedal(
  pattern: Pattern, { from, to, down = true }: { from: number; to: number; down?: boolean },
  { lane = PEDAL as LaneKind, ...options }: LaneOptions & { lane?: LaneKind } = {},
): LaneEdit {
  const [start, end] = [Math.round(Math.min(from, to)), Math.round(Math.max(from, to))]
  const cells: Cells = {
    startOf: (k) => (k > 0 ? end : start), indexOf: (tick) => (tick < start ? -1 : tick < end ? 0 : 1),
    values: Float64Array.of(down ? 127 : 0),
  }
  if (!isSwitch(lane) || !Number.isFinite(end - start)) return { events: pattern.events, chosen: new Set() }
  return replaceRange(pattern, lane, start, end, cells, options)
}

/** Ereignisse der Leiste in `from … to - 1`, auf Wunsch nur mit Werten von `low` bis `high` (einschließlich) */
export function eventsWithin(
  pattern: Pattern, lane: LaneKind, { from, to, low = -Infinity, high = Infinity }: { from: number; to: number; low?: number; high?: number },
): EventSet {
  const { own } = matcher(lane)
  return new Set(pattern.events.filter((e) => own(e) && e[0] >= from && e[0] < to && eventValue(e) >= low && eventValue(e) <= high))
}

/**
 * Verschiebt gewählte Werte in Zeit und Höhe. Stößt einer an den Rand, halten alle an. Trifft einer genau auf einen
 * nicht gewählten derselben Leiste, ersetzt er ihn. Schalter kennen keine Höhe, sie wandern nur in der Zeit.
 */
export function moveEvents(
  pattern: Pattern, lane: LaneKind, chosen: EventSet, by: { ticks?: number; value?: number },
): LaneEdit {
  const { own } = matcher(lane)
  const list = inTime(pattern.events)
  const picked = list.filter((e) => own(e) && chosen.has(e))
  const unchanged = { events: pattern.events, chosen: new Set(picked) }
  let [low, high] = [Infinity, -Infinity]
  for (const e of picked) {
    low = Math.min(low, eventValue(e))
    high = Math.max(high, eventValue(e))
  }
  const range = (amount: number | undefined, least: number, most: number) => clamp(Math.round(amount ?? 0) || 0, Math.min(0, least), Math.max(0, most))
  if (picked.length === 0) return unchanged
  const ticks = range(by.ticks, -picked[0][0], pattern.length - 1 - picked[picked.length - 1][0])
  const value = isSwitch(lane) ? 0 : range(by.value, -low, highestValue(lane) - high)
  if (ticks === 0 && value === 0) return unchanged

  const moved = new Map(picked.map((e) => [e, eventOf(lane, e[0] + ticks, eventValue(e) + value)]))
  const result = { chosen: new Set(moved.values()) }
  if (ticks === 0) return { ...result, events: list.map((e) => moved.get(e) ?? e) }
  const targets = new Set(picked.map((e) => e[0] + ticks))
  const rest = list.filter((e) => !moved.has(e) && !(own(e) && targets.has(e[0])))
  return { ...result, events: merged(rest, [...moved.values()]) }
}

/** Zwei nach Zeit sortierte Listen in einer. Auf demselben Tick steht `added` hinten. */
function merged(rest: readonly MidiEvent[], added: readonly MidiEvent[]): MidiEvent[] {
  const out: MidiEvent[] = []
  let i = 0
  for (const e of rest) {
    while (i < added.length && added[i][0] < e[0]) out.push(added[i++])
    out.push(e)
  }
  while (i < added.length) out.push(added[i++])
  return out
}

/** Löscht gewählte Werte der Leiste. Bis zum nächsten gilt dann wieder der Wert davor. */
export function eraseEvents(pattern: Pattern, lane: LaneKind, chosen: EventSet): LaneEdit {
  const { own } = matcher(lane)
  const events = pattern.events.filter((e) => !(own(e) && chosen.has(e)))
  return { events: events.length === pattern.events.length ? pattern.events : events, chosen: new Set() }
}

/**
 * Lässt Werte weg, solange die Leiste dadurch nirgends mehr als `tolerance` abweicht. Genau bleiben der letzte Wert
 * und jede Rückkehr zur Grundstellung: Sonst bliebe das Tonhöhenrad nach einem Ziehen dauerhaft verstimmt. Mit
 * `chosen` fallen nur gewählte weg.
 */
export function thinLane(pattern: Pattern, lane: LaneKind, tolerance: number, chosen: EventSet | null = null): LaneEdit {
  const { own, resets } = matcher(lane)
  const list = inTime(pattern.events)
  const allowed = isSwitch(lane) ? 0 : Math.max(0, tolerance || 0)
  const valueOf = (e: MidiEvent) => (isSwitch(lane) ? fit(lane, eventValue(e)) : eventValue(e))
  const standard = standardValue(lane)
  // Von hinten: Welche Ereignisse werden auf ihrem eigenen Tick gleich wieder überschrieben, welches ist das letzte?
  const passing = new Set<MidiEvent>()
  let last: MidiEvent | undefined
  let after: MidiEvent | undefined
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]
    if (!own(e) && !resets(e)) continue
    if (own(e) && after?.[0] === e[0]) passing.add(e)
    after = e
    last ??= e
  }

  const dropped = new Set<MidiEvent>()
  let known: number | undefined
  for (const e of list) {
    if (resets(e)) known = standard
    if (!own(e)) continue
    const value = valueOf(e)
    const exact = e === last || value === standard
    const near = known !== undefined && Math.abs(value - known) <= (exact ? 0 : allowed)
    if ((passing.has(e) || near) && (chosen === null || chosen.has(e))) dropped.add(e)
    else known = value
  }
  const kept = new Set<MidiEvent>()
  for (const e of chosen ?? []) if (own(e) && !dropped.has(e)) kept.add(e)
  return { events: dropped.size === 0 ? pattern.events : pattern.events.filter((e) => !dropped.has(e)), chosen: kept }
}

/** Setzt die Regler eines Patterns. Alle Geister-Kopien ändern sich mit. Zu viele Ereignisse: `EditError`. */
export function withEvents(song: Song, patternId: string, events: readonly MidiEvent[]): Song {
  const pattern = song.patterns[patternId]
  if (!pattern || pattern.events === events) return song
  return withinLimits({ ...song, patterns: { ...song.patterns, [patternId]: { ...pattern, events: [...events] } } })
}
