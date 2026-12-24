// Reglerstand an den Nahtstellen des Songablaufs. Importierte Songs setzen Lautstärke, Hall oder Instrument oft nur einmal
// am Anfang. Damit jedes Stück nach dem Umbau klingt wie vorher, steht an seinem Anfang ein Stand-Block: ein Tick lang,
// ohne Noten, mit genau den Reglern, die dort sonst anders stünden. Vorhandene Patterns bleiben unberührt, Geister-Kopien
// also verbunden. Jeder Umbau berechnet die Stand-Blöcke neu; überflüssige verschwinden dabei samt Pattern.
import { CC_RESET, firstAt, stateAt } from "../core/chase"
import type { FlatEvent } from "../core/flatten"
import { Budget, placeTrack } from "../core/place"
import type { MidiEvent, MidiTrack, Part, Pattern, Song } from "../types"

/** Mit diesen IDs beginnen Stand-Blöcke und ihre Patterns. */
export const STATE = "state"
export const isStateId = (id: string) => /^state\d+$/.test(id)

/** Hat jemand einen Stand-Block verlängert, stumm geschaltet oder mit Noten gefüllt, ist er ein gewöhnlicher Block. */
export function isStatePart(patterns: Song["patterns"], part: Part): boolean {
  if (!isStateId(part.id) || part.mute || part.length !== 1) return false
  const pattern = patterns[part.pattern_id]
  return pattern?.length === 1 && pattern.notes.length === 0
}

/** Stand-Blöcke stehen vorn in der Liste: Zur selben Zeit gelten sie vor den Reglern der anderen Blöcke. */
export function stateParts(patterns: Song["patterns"], parts: readonly Part[]): Part[] {
  const end = parts.findIndex((p) => !isStatePart(patterns, p))
  return parts.slice(0, end < 0 ? parts.length : end)
}

type Pair = readonly [msb: number, lsb: number]
type Send = [type: "cc", controller: number, value: number] | [type: "bend" | "program" | "pressure", value: number]

/** Was ein Kanal gerade eingestellt hat. Fehlt ein Eintrag, gilt die Grundstellung. */
interface Controls {
  /** „cc7“, „bend“, „pressure“ */
  values: Map<string, number>
  /** Angewählte Bank. Sie wirkt erst mit dem nächsten Programmwechsel. */
  bank: Pair
  sound: readonly [msb: number, lsb: number, program: number]
  /** (N)RPN: „r0,2“ ist RPN 2, „n1,8“ ist NRPN 1/8 */
  params: Map<string, Pair>
  selected: { registered: boolean; r: Pair; n: Pair }
}

const NULL: Pair = [127, 127]
/** Grundstellung der Regler wie im Klang-Kern (vendor/spessasynth), alle übrigen stehen auf 0 */
export const DEFAULTS = new Map<string, number>([
  ["bend", 8192], ["cc7", 100], ["cc8", 64], ["cc10", 64], ["cc11", 127], ["cc81", 64], ["cc83", 64], ["cc91", 40],
  ...[71, 72, 73, 74, 75, 76, 77, 78].map((cc): [string, number] => [`cc${cc}`, 64]),
])
/** Umfang des Tonhöhenrads, Feinstimmung, Stimmung, Modulationstiefe, Vibrato. Andere Parameter kennt der Klang-Kern nicht. */
const PARAM_DEFAULTS = new Map<string, Pair>([
  ["r0,0", [2, 0]], ["r0,1", [64, 0]], ["r0,2", [64, 0]], ["r0,5", [0, 64]], ["n1,8", [64, 0]], ["n1,9", [64, 0]], ["n1,10", [64, 0]],
])
/** Diese NRPN stellen dasselbe ein wie ein Regler: Es gilt, was zuletzt kam. */
const SAME_AS_CC = new Map([["n1,32", 74], ["n1,33", 71], ["n1,99", 73], ["n1,100", 75], ["n1,102", 72]])
/** Einstellungen einzelner Trommeln. Ein Programmwechsel setzt sie alle zurück. */
const isDrumParam = (key: string) => /^n(2[4-689]|3[01]),/.test(key)
/** 84 gilt nur für die nächste Note, 96 und 97 zählen einen Parameter hoch und runter. */
const PASSING = new Set([84, 96, 97])

/** Fasst den Stand aus `stateAt` zusammen: Dort stehen Bank, Programm und (N)RPN noch als Folge von Ereignissen. */
export function controlsOf(track: MidiTrack, events: readonly MidiEvent[]): Controls {
  const { bank, program } = track.instrument
  const out: Controls = {
    values: new Map(), bank: [bank & 127, bank >> 7], sound: [bank & 127, bank >> 7, program], params: new Map(),
    selected: { registered: true, r: NULL, n: NULL },
  }
  let data: Pair = [0, 0]
  const enter = (next: Pair) => {
    data = next
    const { registered, r, n } = out.selected
    const key = registered ? `r${r}` : `n${n}`
    const cc = SAME_AS_CC.get(key)
    if (cc !== undefined) out.values.set(`cc${cc}`, data[0])
    else if (PARAM_DEFAULTS.has(key) || isDrumParam(key)) out.params.set(key, data)
  }
  const select = (registered: boolean, pick: (old: Pair) => Pair) => {
    out.selected = { ...out.selected, registered, [registered ? "r" : "n"]: pick(registered ? out.selected.r : out.selected.n) }
    data = [0, 0]
  }
  for (const e of events) {
    if (e[1] === "program") {
      out.sound = [...out.bank, e[2]]
      for (const key of out.params.keys()) if (isDrumParam(key)) out.params.delete(key)
    } else if (e[1] !== "cc") out.values.set(e[1], e[2])
    else {
      const [, , cc, value] = e
      if (cc === 0) out.bank = [value, out.bank[1]]
      else if (cc === 32) out.bank = [out.bank[0], value]
      else if (cc === 6) enter([value, data[1]])
      else if (cc === 38) enter([data[0], value])
      else if (cc === 101 || cc === 99) select(cc === 101, (old) => [value, old[1]])
      else if (cc === 100 || cc === 98) select(cc === 100, (old) => [old[0], value])
      else if (cc === 121) out.selected = { registered: true, r: NULL, n: NULL }
      else if (!PASSING.has(cc)) out.values.set(`cc${cc}`, value)
    }
  }
  return out
}

const valueOf = (c: Controls, key: string) => c.values.get(key) ?? DEFAULTS.get(key) ?? 0
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const drumsOf = (c: Controls) => [...c.params].filter(([key]) => isDrumParam(key)).sort(([a], [b]) => (a < b ? -1 : 1))
const sameSound = (a: Controls, b: Controls) => equal([a.sound, a.bank, drumsOf(a)], [b.sound, b.bank, drumsOf(b)])
const differing = (a: Controls, b: Controls) =>
  [...new Set([...a.values.keys(), ...b.values.keys()])].filter((key) => valueOf(a, key) !== valueOf(b, key))
const paramOf = (c: Controls, key: string) => c.params.get(key) ?? PARAM_DEFAULTS.get(key)
const differingParams = (a: Controls, b: Controls) =>
  [...new Set([...a.params.keys(), ...b.params.keys()])].filter((key) => !equal(paramOf(a, key), paramOf(b, key)))

/** Stand vor und nach den eigenen Reglern, die genau auf der Stelle liegen */
export interface Moment {
  before: Controls
  after: Controls
}

/** Ereignisse, die `now` auf den Stand `want` bringen. Was die Stelle ohnehin selbst einstellt, bleibt weg. */
export function transition(now: Moment, want: Moment): MidiEvent[] {
  const open = new Set(differing(now.after, want.after))
  const soundOpen = !sameSound(now.after, want.after)
  if (open.size === 0 && !soundOpen && differingParams(now.after, want.after).length === 0
    && equal(now.after.selected, want.after.selected)) return []

  const [from, to] = [now.before, want.before]
  const out: Send[] = []
  const cc = (controller: number, value: number) => out.push(["cc", controller, value])
  let reset = false
  if (soundOpen) {
    // Eine verstellte Trommel kommt nur mit einem Programmwechsel zurück in die Grundstellung des Kits.
    reset = !equal(from.sound, to.sound) || drumsOf(from).some(([key]) => !to.params.has(key))
    if (reset) {
      cc(0, to.sound[0])
      cc(32, to.sound[1])
      out.push(["program", to.sound[2]])
    }
    if (!equal(reset ? to.sound.slice(0, 2) : from.bank, to.bank)) {
      cc(0, to.bank[0])
      cc(32, to.bank[1])
    }
  }
  const params = new Set(differingParams(from, to).filter((key) => paramOf(to, key)))
  if (reset) for (const [key] of drumsOf(to)) params.add(key)
  for (const key of params) {
    const [select, number] = [key[0] === "r" ? [101, 100] : [99, 98], key.slice(1).split(",").map(Number)]
    const [msb, lsb] = paramOf(to, key)!
    cc(select[0], number[0])
    cc(select[1], number[1])
    cc(6, msb)
    if (lsb > 0) cc(38, lsb)
  }
  if (params.size > 0 || !equal(from.selected, to.selected)) {
    const { registered, r, n } = to.selected
    const pairs: [number, number, Pair][] = [[99, 98, n], [101, 100, r]]
    for (const [msb, lsb, pair] of registered ? pairs : pairs.reverse()) {
      cc(msb, pair[0])
      cc(lsb, pair[1])
    }
  }
  const number = (key: string) => (key.startsWith("cc") ? Number(key.slice(2)) : 128)
  for (const key of differing(from, to).filter((k) => open.has(k)).sort((a, b) => number(a) - number(b))) {
    const value = valueOf(to, key)
    if (key === "bend" || key === "pressure") out.push([key, value])
    else cc(number(key), value)
  }
  return out.map((e) => [0, ...e] as MidiEvent)
}

/** Regler einer Spur in Ticks statt Sekunden, zur selben Zeit in der Reihenfolge der Blöcke */
export function eventsOf(patterns: Song["patterns"], track: MidiTrack, parts: Part[]): FlatEvent[] {
  const silent = Object.fromEntries(parts.map((p) => [p.pattern_id, { ...patterns[p.pattern_id], notes: [] }]))
  return placeTrack(silent, { ...track, parts }, new Budget()).events
    .map(({ tick, event }): FlatEvent => ({ time: tick, type: "event", event })).sort((a, b) => a.time - b.time)
}

/** Geht einmal vorwärts durch die Regler einer Spur, statt für jede Stelle von vorn zu beginnen. */
class Walk {
  private state: MidiEvent[] = []
  private next = 0
  private readonly events: readonly FlatEvent[]
  constructor(events: readonly FlatEvent[]) {
    this.events = events
  }
  /** Stand nach allem vor `tick` und den ersten `count` Ereignissen auf `tick` */
  to(tick: number, count = 0): MidiEvent[] {
    let end = this.next
    while (end < this.events.length && this.events[end].time < tick) end++
    for (; count > 0 && this.events[end]?.time === tick; count--) end++
    this.add(this.events.slice(this.next, end))
    this.next = end
    return this.state
  }
  add(events: readonly FlatEvent[]): void {
    if (events.length > 0) this.state = stateAt([...asFlat(this.state), ...events], Infinity)
  }
}
const asFlat = (events: readonly MidiEvent[]) => events.map((event): FlatEvent => ({ time: 0, type: "event", event }))

/** Alte Stelle `from` liegt jetzt bei `at`. */
export interface Seam {
  from: number
  at: number
  /** Hier beginnen andere Noten: Pedal, Tonhöhenrad und was sonst nur zu den alten gehört, gilt nicht weiter. */
  fresh?: true
}

/**
 * Stand-Blöcke einer umgebauten Spur. `moved` sind ihre übrigen Blöcke nach dem Umbau, `seams` die Anfänge der Stücke
 * und die neuen Stellen der alten Stand-Blöcke.
 */
export function restoreState(
  song: Song, track: MidiTrack, moved: Part[], seams: Seam[], ids: { part: () => string; pattern: () => string },
): { parts: Part[]; patterns: Record<string, Pattern> } {
  const old = stateParts(song.patterns, track.parts)
  const none = { parts: [], patterns: {} }
  const oldEvents = eventsOf(song.patterns, track, track.parts)
  const newEvents = eventsOf(song.patterns, track, moved)
  if (oldEvents.length === 0 && newEvents.length === 0) return none

  const points = [...new Map(seams.map((s) => [s.at, s])).values()].sort((a, b) => a.at - b.at)
    .filter(({ at }, i, all) => moved.some((p) => p.tick_start < (all[i + 1]?.at ?? Infinity) && p.tick_start + p.length > at))
  const moment = (walk: Walk, tick: number, first: number): Moment => {
    const before = controlsOf(track, walk.to(tick, first))
    return { before, after: controlsOf(track, walk.to(tick, Infinity)) }
  }
  const wanted = new Map<number, Moment>()
  const fresh = new Map<number, MidiEvent[]>()
  const oldWalk = new Walk(oldEvents)
  for (const from of [...new Set(points.map((p) => p.from))].sort((a, b) => a - b)) {
    const own = old.filter((p) => p.tick_start === from).reduce((n, p) => n + song.patterns[p.pattern_id].events.length, 0)
    fresh.set(from, [...oldWalk.to(from, own), [0, "cc", CC_RESET, 0]])
    wanted.set(from, moment(oldWalk, from, 0))
  }

  const spare = [...old]
  const parts: Part[] = []
  const patterns: Record<string, Pattern> = {}
  let walk = new Walk(newEvents)
  /** Der Stand aus `fresh`, dazu was die neuen Blöcke gleich selbst einstellen */
  const begin = (from: number, at: number): Moment => {
    const state = asFlat(fresh.get(from)!)
    const own = newEvents.slice(firstAt(newEvents, at)).filter((e) => e.time === at)
    return { before: controlsOf(track, stateAt(state, Infinity)), after: controlsOf(track, stateAt([...state, ...own], Infinity)) }
  }
  for (const { from, at, fresh: isFresh } of points) {
    const start = walk.to(at)
    const events = transition(moment(walk, at, 0), isFresh ? begin(from, at) : wanted.get(from)!)
    if (events.length === 0) continue
    walk = new Walk(newEvents.slice(firstAt(newEvents, at)))
    walk.add(asFlat([...start, ...events]))
    const same = spare.findIndex((p) => equal(song.patterns[p.pattern_id].events, events))
    if (same >= 0) {
      const [part] = spare.splice(same, 1)
      parts.push(part.tick_start === at ? part : { ...part, tick_start: at })
      continue
    }
    const pattern_id = ids.pattern()
    patterns[pattern_id] = { name: "", kind: "notes", length: 1, grid: { steps: 16, swing: 0 }, notes: [], events }
    parts.push({ id: ids.part(), pattern_id, tick_start: at, length: 1, offset: 0, mute: false })
  }
  return { parts, patterns }
}
