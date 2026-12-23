// Gespieltes mit Uhrzeit → Noten und Regler in Song-Ticks. Reine Funktionen.
//
// Eine Aufnahme besteht aus Runden. Eine neue beginnt am Loop-Sprung oder wenn jemand im Lauf springt. An ihrem Ende
// enden gehaltene Tasten, Pedale gehen hoch und das Tonhöhenrad geht in die Mitte: Sonst hinge der Song dort fest.
// Gehaltene Pedale gelten in der nächsten Runde von Anfang an weiter.
import { isLane, isSwitch, type LaneKind } from "../edit/lanes"
import type { Span } from "../engine/timeline"
import { secondIn } from "../engine/timeline"
import type { PlayEvent } from "../studio/record/playEvents"
import type { MidiEvent } from "../types"
import { cutSpans } from "./spanLog"

/** So viel zu früh darf ein Ton kommen und meint trotzdem die Eins, nach dem Vorzähler und am Loop-Sprung */
export const EARLY_S = 0.1
export const BEND_MIDDLE = 8192

/** Songstellen in ganzen Ticks, `end` gehört nicht mehr dazu */
export interface TakeNote {
  start: number
  end: number
  pitch: number
  velocity: number
}

export interface TakeRound {
  /** Aufgenommener Bereich, `to` gehört nicht mehr dazu */
  from: number
  to: number
  /** Begann mit einem Loop-Sprung */
  jump: boolean
  notes: TakeNote[]
  /** Der Tick zählt ab Songanfang. Nach Zeit, je Regler und Tick höchstens einer. */
  events: MidiEvent[]
}
export interface Take {
  rounds: TakeRound[]
}

export interface TakeTime {
  /** Protokoll der Zeitachse, siehe spanLog.ts */
  spans: readonly Span[]
  /** Uhrzeit, zu der die Aufnahme beginnt. Ohne Angabe mit dem ersten Abschnitt. */
  start?: number
  /** Uhrzeit, zu der sie endet */
  end: number
  /** So viel kommt Gespieltes zu spät an (Ausgabe und Eingabe zusammen), in Millisekunden */
  delayMs?: number
}

export const laneOf = (e: MidiEvent): LaneKind => (e[1] === "cc" ? { type: "cc", controller: e[2] } : { type: e[1] as "bend" })
export const laneKey = (e: MidiEvent): string => (e[1] === "cc" ? `cc${e[2]}` : e[1])
const put = (tick: number, [, ...rest]: MidiEvent) => [tick, ...rest] as unknown as MidiEvent
/** Grundstellung eines Pedals oder Rads, das gerade nicht darin steht */
function released(e: MidiEvent, tick: number): MidiEvent | null {
  if (e[1] === "bend") return e[2] === BEND_MIDDLE ? null : [tick, "bend", BEND_MIDDLE]
  return e[1] === "cc" && isSwitch(laneOf(e)) && e[3] >= 64 ? [tick, "cc", e[2], 0] : null
}

/** Regler eines Ausschnitts, vorn mit dem, was noch gehalten wird (`all`: mit allem davor), hinten losgelassen */
function frame(raw: readonly MidiEvent[], from: number, to: number, all = false): { events: MidiEvent[]; touched: boolean } {
  const state = new Map<string, MidiEvent>()
  const out = new Map<string, MidiEvent>()
  for (const e of raw) if (e[0] < from) state.set(laneKey(e), e)
  for (const [key, e] of state) if (all || released(e, 0)) out.set(`${from} ${key}`, put(from, e))
  const inside = raw.filter((e) => e[0] >= from && e[0] < to)
  for (const e of inside) {
    state.set(laneKey(e), e)
    out.set(`${e[0]} ${laneKey(e)}`, e)
  }
  for (const [key, e] of state) {
    const end = released(e, to - 1)
    if (end) out.set(`${to - 1} ${key}`, end)
  }
  return { events: to > from ? [...out.values()].sort((a, b) => a[0] - b[0]) : [], touched: inside.length > 0 }
}

/** Ein- und Ausstieg: Es zählt nur, was im Bereich beginnt. Am Ausstieg endet, was noch klingt. `null`: nichts übrig */
export function clipRound(round: TakeRound, range: { from: number; to: number }): TakeRound | null {
  const [from, to] = [Math.max(round.from, range.from), Math.min(round.to, range.to)]
  if (to <= from) return null
  const notes = round.notes.filter((n) => n.start >= from && n.start < to).map((n) => (n.end > to ? { ...n, end: to } : n))
  const { events, touched } = frame(round.events, from, to)
  return notes.length > 0 || touched ? { ...round, from, to, notes, events: notes.length > 0 || touched ? events : [] } : null
}

const whole = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(value)))
const valid = (e: PlayEvent) => Object.values(e).every((v) => typeof v === "string" || Number.isFinite(v))
  && (e.type === "on" || e.type === "off" ? Number.isInteger(e.pitch) && e.pitch >= 0 && e.pitch <= 127
    // Bankwahl, Parameter und Kanal-Befehle verstellten den Klang der Spur, sie gehören nicht in eine Aufnahme.
    : e.type === "bend" || (Number.isInteger(e.controller) && e.controller >= 0 && isLane({ type: "cc", controller: e.controller })))

interface Stretch {
  at: number
  until: number
  span: Span
  round: number
}

export function takeOf(played: readonly PlayEvent[], { spans, start = -Infinity, end, delayMs = 0 }: TakeTime): Take {
  const cut = cutSpans(spans, start, end)
  const rounds: TakeRound[] = []
  const stretches: Stretch[] = []
  const ends: number[] = []
  const tickIn = (span: Span, time: number) => span.clock.toTicks(secondIn(span, time))
  for (const span of cut) {
    const [from, to] = [tickIn(span, span.at), tickIn(span, span.until)]
    const last = rounds[rounds.length - 1]
    // Neues Tempo oder ein neuer Loop im Lauf teilt nur den Abschnitt, die Songstelle läuft weiter.
    if (last && !span.jump && Math.abs(last.to - from) < 1.5 && span.at - ends[ends.length - 1] < 1e-6) {
      last.to = Math.round(to)
      ends[ends.length - 1] = span.until
    } else {
      rounds.push({ from: Math.round(from), to: Math.round(to), jump: span.jump, notes: [], events: [] })
      ends.push(span.until)
    }
    stretches.push({ at: span.at, until: span.until, span, round: rounds.length - 1 })
  }
  if (stretches.length === 0) return { rounds }
  const first = stretches[0].at
  // Nur vor dem Einsatz der Wiedergabe. Wer mitten im Lauf aufnimmt, meint mit einem Ton davor nicht den Anfang.
  const early = !spans.some((s) => s.at < first && s.until > first)
  const place = (time: number): Stretch | undefined => stretches[stretches.findLastIndex((s) => s.at <= time)]
  const tickAt = (s: Stretch, time: number) => whole(tickIn(s.span, time), rounds[s.round].from, rounds[s.round].to)

  const note = (pitch: number, velocity: number, on: number, off: number) => {
    let [from, to] = [on, off]
    if (early && on < first && first - on <= EARLY_S) [from, to] = [first, off > first ? off : first + (off - on)]
    let s = place(from)
    if (!s || from >= s.until) return
    const roundEnd = ends[s.round]
    // Kurz vor dem Loop-Sprung angeschlagen und darüber gehalten: Gemeint ist die Eins der nächsten Runde.
    if (to > roundEnd && roundEnd - from <= EARLY_S) {
      const next = place(roundEnd)
      if (next?.span.jump && next.at === roundEnd) [s, from] = [next, roundEnd]
    }
    const round = rounds[s.round]
    const begin = Math.min(tickAt(s, from), round.to - 1)
    const stop = to >= ends[s.round] ? round.to : tickAt(place(to)!, to)
    if (begin >= round.from) round.notes.push({ start: begin, end: Math.max(begin + 1, stop), pitch, velocity: whole(velocity, 1, 127) })
  }

  const held = new Map<number, { velocity: number; time: number }>()
  const raw: { time: number; event: MidiEvent }[] = []
  const events = played.filter(valid).map((e) => ({ ...e, time: e.time - delayMs / 1000 })).sort((a, b) => a.time - b.time)
  for (const e of events) {
    if (e.type === "bend") raw.push({ time: e.time, event: [0, "bend", whole(e.value, 0, 16383)] })
    else if (e.type === "cc") raw.push({ time: e.time, event: [0, "cc", e.controller, whole(e.value, 0, 127)] })
    else {
      // Zweimal angeschlagen ohne Loslassen: Die erste Note endet dort.
      const old = held.get(e.pitch)
      if (old) note(e.pitch, old.velocity, old.time, e.time)
      held.delete(e.pitch)
      if (e.type === "on" && e.velocity > 0) held.set(e.pitch, { velocity: e.velocity, time: e.time })
    }
  }
  for (const [pitch, { velocity, time }] of held) note(pitch, velocity, time, Infinity)

  // Was in den Pausen verstellt wird, gilt wie gehaltenes Pedal ab der nächsten Runde.
  rounds.forEach((round, i) => {
    const mine = raw.filter(({ time }) => time < ends[i]).map(({ time, event }) => {
      const s = place(time)
      return put(s && s.round === i && time < s.until ? Math.min(tickAt(s, time), round.to - 1) : round.from - 1, event)
    })
    const { events: framed, touched } = frame(mine, round.from, round.to, i === 0)
    round.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
    if (round.notes.length > 0 || touched) round.events = framed
  })
  return { rounds }
}
