// Was die Pianorolle von einem Block zeigt. Alle Ticks zählen ab Pattern-Anfang. Reine Funktionen.
import { isStatePart } from "../../edit/seamState"
import { slotOf } from "../../edit/slots"
import type { MidiTrack, Note, Part, Pattern, SlotName, Song } from "../../types"
import { trackColor } from "../facts"
import { barEnd, barStretches, type BarStretch } from "../timeline/grid"

export const PITCHES = 128
/** Neue Noten schlagen so stark an. */
export const VELOCITY = 100
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

/** C4 ist das eingestrichene c (MIDI 60). */
export const pitchName = (pitch: number): string => `${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`
export const isBlack = (pitch: number): boolean => NAMES[pitch % 12].length > 1

export interface Roll {
  track: MidiTrack
  part: Part
  pattern: Pattern
  color: string
  /** Songstelle des Pattern-Anfangs im ersten Durchlauf, bei einem Versatz auch vor dem Block */
  origin: number
  /** Takte des Songs, gezählt ab Pattern-Anfang */
  bars: BarStretch[]
  /** So weit lässt sich rollen: etwas über das Pattern-Ende und den letzten Ton hinaus */
  end: number
  /** So viele andere Blöcke benutzen dieselben Noten. */
  others: number
  /** Platz der Spur, auf dem das Pattern liegt */
  slot: SlotName | undefined
  /** Das Pattern liegt nur auf seinem Platz, `part` ist gedacht und steht nicht im Song (`slotPart`). */
  loose: boolean
}

/** Takte des Songs aus Sicht des Patterns. Beginnt es vor dem Song, zählen sie rückwärts weiter. */
export function barsFrom(bars: readonly BarStretch[], origin: number): BarStretch[] {
  const out = bars.filter((s) => s.end > origin).map((s) => ({ ...s, start: s.start - origin, end: s.end - origin }))
  const [first] = out
  if (first.start > 0) {
    const missing = Math.ceil(first.start / first.length)
    out[0] = { ...first, start: first.start - missing * first.length, bar: first.bar - missing }
  }
  return out
}

/** Der ausgewählte Block, bei mehreren der erste im Song */
export function chosenPart(song: Song | null, ids: ReadonlySet<string>): { track: MidiTrack; part: Part } | null {
  if (!song || ids.size === 0) return null
  for (const track of song.tracks) {
    if (track.kind !== "midi") continue
    const part = track.parts.find((p) => ids.has(p.id) && !isStatePart(song.patterns, p))
    if (part) return { track, part }
  }
  return null
}

export function buildRoll(song: Song, track: MidiTrack, part: Part, loose = false): Roll {
  const pattern = song.patterns[part.pattern_id]
  const origin = part.tick_start - part.offset
  const bars = barsFrom(barStretches(song.signature_map), origin)
  const last = Math.max(pattern.length, noteOrder(pattern).end)
  const users = song.tracks.reduce((n, t) => n + (t.kind === "midi" ? t.parts.filter((p) => p.pattern_id === part.pattern_id).length : 0), 0)
  return {
    track, part, pattern, origin, bars, others: loose ? 0 : users - 1, slot: slotOf(track, part.pattern_id), loose,
    color: trackColor(track, song.tracks.indexOf(track)), end: Math.max(barEnd(bars, last), last + bars[0].beat),
  }
}

interface NoteOrder {
  /** Nach Anfang */
  notes: Note[]
  longest: number
  end: number
  low: number
  high: number
}
const known = new WeakMap<Pattern["notes"], NoteOrder>()

/** Einmal je Notenliste gerechnet, der Song ist unveränderlich. */
export function noteOrder({ notes }: Pattern): NoteOrder {
  let order = known.get(notes)
  if (!order) {
    order = { notes: [...notes].sort((a, b) => a[0] - b[0]), longest: 0, end: 0, low: 127, high: 0 }
    for (const [tick, length, pitch] of notes) {
      order.longest = Math.max(order.longest, length)
      order.end = Math.max(order.end, tick + length)
      order.low = Math.min(order.low, pitch)
      order.high = Math.max(order.high, pitch)
    }
    known.set(notes, order)
  }
  return order
}

/** Noten, die zwischen `from` und `to` klingen, nach Anfang. Die letzte liegt beim Zeichnen oben. */
export function notesBetween(pattern: Pattern, from: number, to: number): Note[] {
  const { notes, longest } = noteOrder(pattern)
  let low = 0
  let high = notes.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (notes[mid][0] < from - longest) low = mid + 1
    else high = mid
  }
  const out: Note[] = []
  for (let i = low; i < notes.length && notes[i][0] < to; i++) if (notes[i][0] + notes[i][1] > from) out.push(notes[i])
  return out
}

export interface Stroke {
  /** Wo der Stift angesetzt hat */
  at: number
  from: number
  to: number
}

/**
 * Note zu einem Strich. Noten derselben Tonhöhe begrenzen ihn: Übereinander wären sie nicht mehr zu greifen. Sie beginnt
 * immer im Pattern und darf darüber hinausklingen. `null`: Dort ist kein Platz.
 */
export function drawnNote(pattern: Pattern, pitch: number, { at, from, to }: Stroke, velocity = VELOCITY): Note | null {
  if (at >= pattern.length || pitch < 0 || pitch >= PITCHES) return null
  let [low, high] = [0, Infinity]
  for (const [tick, length, own] of pattern.notes) {
    if (own !== pitch) continue
    if (tick > at) high = Math.min(high, tick)
    else low = Math.max(low, tick + length)
  }
  const start = Math.max(low, Math.round(from))
  const end = Math.min(high, Math.round(to))
  return low > at || start >= pattern.length || end <= start ? null : [start, end - start, pitch, velocity]
}
