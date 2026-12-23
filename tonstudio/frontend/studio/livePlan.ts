// Live-Umschalten, Teil Zeitplan: Wann übernimmt auf einer Spur welcher Pattern-Platz? Reine Funktionen, Ticks im Song.
import { barAt } from "../core/bars"
import { tempoClock } from "../core/time"
import { LOOKAHEAD_S } from "../engine/scheduler"
import { MIN_LOOP_S, type Loop } from "../engine/timeline"
import type { SlotName, Song } from "../types"

/** Die Spur schweigt. */
export const STOP = "stop"
/** Platz, `null`: die Blöcke der Spur */
export type LiveSlot = SlotName | typeof STOP | null
export const isPlace = (slot: LiveSlot | undefined): slot is SlotName => slot !== undefined && slot !== null && slot !== STOP

/** Ab `from` spielt `slot`, das Pattern beginnt dort mit Schritt 1. */
export interface LiveSegment {
  from: number
  slot: LiveSlot
}

export interface LivePlan {
  /** Aufsteigend, das letzte gilt bis zum Schluss */
  segments: readonly LiveSegment[]
  /** Übernimmt beim nächsten Loop-Sprung. Fehlt es, bleibt dort das letzte Segment. */
  jump?: LiveSlot
  /** Kam zu spät für den nächsten Loop-Sprung und gilt am Taktende danach */
  wish?: LiveSlot
  /** Kurz vor dem Loop-Sprung: Davor liegt schon, was nach dem Sprung kommt, ab hier noch das Bisherige. */
  cut?: number
}

/** Wo die Wiedergabe steht */
export interface LivePlace {
  song: Song
  tick: number
  loop: Loop | null
}

/** Näher darf eine Umschaltstelle nicht liegen: Gesendetes lässt sich nicht zurücknehmen. */
const GUARD_S = LOOKAHEAD_S + 0.1
/** So lange vor dem Loop-Sprung wird umgelegt */
const CUT_S = 0.5

const secondsTo = ({ song, tick }: LivePlace, to: number): number => {
  const clock = tempoClock(song.tempo_map)
  return clock.toSeconds(to) - clock.toSeconds(tick)
}
/** Stelle, die eine Spur mit Zeitversatz gerade spielt. Der Ablaufplaner plant sie um diesen Versatz früher oder später. */
export function heardTick({ song, tick, loop }: LivePlace, delayMs: number): number {
  if (delayMs === 0) return tick
  const clock = tempoClock(song.tempo_map)
  const second = clock.toSeconds(tick) - delayMs / 1000
  if (loop && tick >= loop.from && tick < loop.to) {
    const [from, to] = [clock.toSeconds(loop.from), clock.toSeconds(loop.to)]
    if (to - from >= MIN_LOOP_S) return clock.toTicks(from + ((((second - from) % (to - from)) + (to - from)) % (to - from)))
  }
  return clock.toTicks(Math.max(0, second))
}
/** Der Loop, in dem oder vor dem die Wiedergabe steht. Hinter seinem Ende springt nichts mehr. */
export const activeLoop = (at: LivePlace): Loop | null =>
  at.loop && at.tick < at.loop.to && secondsTo({ ...at, tick: at.loop.from }, at.loop.to) >= MIN_LOOP_S ? at.loop : null

const lastOf = (plan: LivePlan): LiveSegment => plan.segments[plan.segments.length - 1]
const START: LivePlan = { segments: [{ from: 0, slot: null }] }

/** Was gerade klingt */
export const nowOf = (plan: LivePlan, tick: number): LiveSlot => (plan.segments.findLast((s) => s.from <= tick) ?? plan.segments[0]).slot
/** Was als Nächstes kommt, `undefined`: nichts wartet */
export function nextOf(plan: LivePlan, tick: number): LiveSlot | undefined {
  if (plan.wish !== undefined) return plan.wish
  return plan.jump !== undefined ? plan.jump : plan.segments.find((s) => s.from > tick && s !== plan.segments[0])?.slot
}
/** Was nach allem Warten gilt */
export const goalOf = (plan: LivePlan): LiveSlot => (plan.wish !== undefined ? plan.wish : afterJump(plan))
export const afterJump = (plan: LivePlan): LiveSlot => (plan.jump !== undefined ? plan.jump : lastOf(plan).slot)
/** Die Spur spielt wieder ihre Blöcke, und nichts wartet. */
export const isOver = (plan: LivePlan, tick: number): boolean => goalOf(plan) === null && nowOf(plan, tick) === null && nextOf(plan, tick) === undefined

/** Der Teil, der noch zählt: das laufende Segment und was danach kommt */
export const upcoming = (plan: LivePlan, tick: number): LiveSlot[] =>
  [...plan.segments.slice(Math.max(0, plan.segments.findLastIndex((s) => s.from <= tick))).map((s) => s.slot), ...[plan.jump, plan.wish].filter((s) => s !== undefined)]

/** Vergisst Segmente, die vor `from` zu Ende waren. Sonst würde der Plan mit jedem Umschalten länger. */
export function pruned(plan: LivePlan, from: number): LivePlan {
  const first = plan.segments.findLastIndex((s) => s.from <= from)
  return first > 0 ? { ...plan, segments: plan.segments.slice(first) } : plan
}

/** So viel schreibt das endlose Spielen voraus. Ist die Hälfte verbraucht, geht es weiter. */
const WINDOW_S = 60
/** So viel bleibt dahinter stehen, mehr als der größte Zeitversatz einer Spur */
const BEHIND_S = 4

/** Ausschnitt des Songs, der beim endlosen Spielen ausgeschrieben wird. Ein Loop liegt immer ganz darin. */
export function windowAt(at: LivePlace): Loop {
  const { signature_map, tempo_map } = at.song
  const clock = tempoClock(tempo_map)
  const now = clock.toSeconds(at.tick)
  const from = barAt(signature_map, clock.toTicks(Math.max(0, now - BEHIND_S))).start
  const to = barAt(signature_map, clock.toTicks(now + WINDOW_S)).next
  const loop = activeLoop(at)
  return loop ? { from: Math.min(from, loop.from), to: Math.max(to, loop.to) } : { from, to }
}
export function windowFits(window: Loop, at: LivePlace): boolean {
  const loop = activeLoop(at)
  if (loop) return window.from <= Math.min(loop.from, at.tick) && window.to >= loop.to
  return window.from <= at.tick && secondsTo(at, window.to) > WINDOW_S / 2
}

/** Im Stillstand oder nach einem Sprung: gilt sofort, gezählt ab dem Taktstrich davor. */
export const planAt = ({ song, tick }: LivePlace, slot: LiveSlot): LivePlan => ({ segments: [{ from: barAt(song.signature_map, tick).start, slot }] })

/** Im Lauf gewählt: gilt ab dem nächsten Taktende oder Loop-Sprung, der noch zu schaffen ist. Der letzte Wunsch zählt. */
export function choose(plan: LivePlan = START, slot: LiveSlot, at: LivePlace): LivePlan {
  const loop = activeLoop(at)
  const fixed = plan.segments.filter((s, i) => i === 0 || secondsTo(at, s.from) < GUARD_S)
  const base: LivePlan = { segments: fixed.length === plan.segments.length ? plan.segments : fixed }
  if (loop && secondsTo(at, loop.to) < GUARD_S) {
    const coming: LivePlan = { ...plan, wish: undefined }
    return afterJump(coming) === slot ? coming : { ...coming, wish: slot }
  }
  if (lastOf(base).slot === slot) return base
  let next = barAt(at.song.signature_map, at.tick).next
  while (secondsTo(at, next) < GUARD_S) ({ next } = barAt(at.song.signature_map, next))
  return loop && next >= loop.to ? { ...base, jump: slot } : { segments: [...base.segments, { from: next, slot }] }
}

/** Fällig kurz vor dem Loop-Sprung, wenn danach etwas anderes liegen muss als jetzt. Sonst kommt derselbe Plan zurück. */
export function prepareJump(plan: LivePlan, at: LivePlace): LivePlan {
  const loop = activeLoop(at)
  if (!loop || plan.cut !== undefined || at.tick <= loop.from + 1) return plan
  if (plan.jump === undefined && plan.segments.length === 1 && plan.segments[0].from === loop.from) return plan
  const long = secondsTo({ ...at, tick: loop.from }, loop.to)
  return secondsTo(at, loop.to) > Math.min(CUT_S, long * 0.6) ? plan : { ...plan, cut: Math.floor(at.tick) }
}

/** Nach dem Loop-Sprung: Das Pattern beginnt am Loop-Anfang neu. */
export function jumped(plan: LivePlan, at: LivePlace): LivePlan {
  const { segments, jump, wish } = plan
  const from = at.loop?.from ?? 0
  const settled = segments.length === 1 && segments[0].from === from && jump === undefined && plan.cut === undefined
  const next: LivePlan = settled ? { segments } : { segments: [{ from, slot: afterJump(plan) }] }
  return wish === undefined ? (settled ? plan : next) : choose(next, wish, at)
}

/** Loop im Lauf geändert: Was auf den alten Sprung wartete, sucht sich eine neue Stelle. */
export function loopChanged(plan: LivePlan, at: LivePlace): LivePlan {
  const base: LivePlan = { segments: plan.segments }
  return plan.jump === undefined && plan.wish === undefined ? base : choose(base, goalOf(plan), at)
}
