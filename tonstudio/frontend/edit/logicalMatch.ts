// Welche Ereignisse erfüllen die Bedingungen einer Regel? Reine Funktionen, gebraucht von logicalRun.ts.
import type { Note, Pattern } from "../types"
import { isNoteEvent, kindOf, readField, type SongEvent } from "./eventFields"
import { orderedEvents, type EventChoice } from "./eventList"
import { eventField, type Condition, type Group, type RuleBody } from "./logicalRule"

/** Takte aus Sicht des Patterns. `BarStretch` passt. */
export interface RuleBar {
  start: number
  /** Ticks je Zählzeit und je Takt */
  beat: number
  length: number
}
export interface RulePlace {
  bars: readonly RuleBar[]
  /** Nur diese, `null`: alle */
  only: EventChoice | null
}

/** So viele Ticks dürfen die Töne eines gespielten Akkords auseinanderliegen, bei 120 BPM rund 16 ms. */
export const CHORD_TICKS = 15

const wrap = (value: number, by: number) => ((value % by) + by) % by
export function barOf(bars: readonly RuleBar[], tick: number): RuleBar {
  let found = bars[0]
  for (const bar of bars) if (bar.start <= tick) found = bar
  return found
}

interface Chord {
  low: number
  high: number
}
/** Akkord jeder Note, die mit mindestens einem anderen Ton zusammen beginnt. Er zählt ab seinem ersten Ton. */
function chordsOf(notes: readonly Note[]): Map<SongEvent, Chord> {
  const out = new Map<SongEvent, Chord>(), sorted = [...notes].sort((a, b) => a[0] - b[0])
  for (let i = 0; i < sorted.length;) {
    let end = i, low = 127, high = 0
    for (; end < sorted.length && sorted[end][0] - sorted[i][0] <= CHORD_TICKS; end++) { low = Math.min(low, sorted[end][2]); high = Math.max(high, sorted[end][2]) }
    if (high > low) for (let k = i; k < end; k++) out.set(sorted[k], { low, high })
    i = end
  }
  return out
}

/** Noten zählen zusammen, Regler je Nummer. */
const laneOf = (x: SongEvent) => (x[1] === "cc" ? `cc${x[2]}` : kindOf(x))

type Tester = (x: SongEvent) => boolean

/** Test ohne „jedes n-te“, das hängt an den Nachbarn */
function tester(c: Condition, pattern: Pattern, list: readonly SongEvent[], bars: readonly RuleBar[]): Tester {
  switch (c.test) {
    case "kind": return (x) => kindOf(x) === c.kind
    case "range": return (x) => {
      const field = eventField(x, c.field), value = field && readField(x, field)
      return value !== null && (c.min === null || value >= c.min) && (c.max === null || value <= c.max)
    }
    case "tone": return (x) => isNoteEvent(x) && x[2] % 12 === c.tone
    case "beat": return ({ 0: tick }) => {
      const { start, beat, length } = barOf(bars, tick), inside = wrap(tick - start, length)
      if (c.tolerance === null) return Math.floor(inside / beat) === c.beat - 1
      const away = Math.abs(inside - (c.beat - 1) * beat)
      return (c.beat - 1) * beat < length && Math.min(away, length - away) <= c.tolerance
    }
    case "grid": return ({ 0: tick }) => {
      const over = wrap(tick - barOf(bars, tick).start, c.step)
      return Math.min(over, c.step - over) <= c.tolerance
    }
    case "block": return ({ 0: tick }) => { const at = (tick / pattern.length) * 100; return at >= c.min && at < c.max }
    case "chord": {
      const chords = chordsOf(pattern.notes)
      return (x) => { const chord = chords.get(x); return !!chord && (c.role === "any" || x[2] === (c.role === "top" ? chord.high : chord.low)) }
    }
    case "edge": {
      const ends = new Map<string, SongEvent>()
      for (const x of list) if (c.edge === "last" || !ends.has(laneOf(x))) ends.set(laneOf(x), x)
      return (x) => ends.get(laneOf(x)) === x
    }
    case "every": return () => true
  }
}

/** Trifft die Gruppe auf das i-te Ereignis der Liste zu? */
function groupHits({ match, conditions }: Group, pattern: Pattern, list: readonly SongEvent[], bars: readonly RuleBar[]): boolean[] {
  if (conditions.length === 0) return list.map(() => true)
  const all = match === "all"
  const plain = conditions.filter((c) => c.test !== "every").map((c) => ({ test: tester(c, pattern, list, bars), negate: c.negate === true }))
  const base = list.map((x) => (all ? plain.every((p) => p.test(x) !== p.negate) : plain.some((p) => p.test(x) !== p.negate)))
  const out = [...base]
  for (const c of conditions) {
    if (c.test !== "every") continue
    const counts = new Map<string, number>()
    list.forEach((x, i) => {
      if (all && !base[i]) return
      const lane = laneOf(x), nr = counts.get(lane) ?? 0
      counts.set(lane, nr + 1)
      const hit = (nr >= c.offset - 1 && (nr - c.offset + 1) % c.n === 0) !== (c.negate === true)
      out[i] = all ? out[i] && hit : out[i] || hit
    })
  }
  return out
}

/** Treffer nach Zeit */
export function findHits(pattern: Pattern, { match, groups }: Pick<RuleBody, "match" | "groups">, { bars, only }: RulePlace): SongEvent[] {
  const ordered = orderedEvents(pattern), list = only ? ordered.filter((x) => only.has(x)) : ordered
  const hits = groups.map((g) => groupHits(g, pattern, list, bars))
  return list.filter((_, i) => hits.length === 0 || (match === "all" ? hits.every((h) => h[i]) : hits.some((h) => h[i])))
}
