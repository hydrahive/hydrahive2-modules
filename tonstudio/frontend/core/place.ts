// Schreibt Blöcke und Wiederholungen einer MIDI-Spur in Song-Ticks aus. Wiedergabe, Render und MIDI-Export benutzen
// denselben Code. Zusätze einer Note (Wahrscheinlichkeit, Wirbel, Verschiebung) und Swing kommen in Paket E, bis dahin
// zählt die Note normal.
import { EngineError } from "../engine/errors"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Song } from "../types"

/** Noten und Regler-Ereignisse zusammen. Doppelt so viel, wie ein Song selbst höchstens enthält (Backend-Grenzen). */
export const MAX_FLAT_EVENTS = 600_000

export interface PlacedNote {
  start: number
  end: number
  pitch: number
  velocity: number
}

export interface PlacedTrack {
  /** In der Reihenfolge der Blöcke, nicht nach Zeit. Gleiche Tonhöhen dürfen sich überlappen. */
  notes: PlacedNote[]
  /** Der Tick im Ereignis selbst zählt ab Pattern-Anfang, es gilt `tick`. */
  events: { tick: number; event: MidiEvent }[]
}

/** Zählt jedes ausgeschriebene Element, bevor es entsteht: So bricht ein riesiger Block sofort ab. */
export class Budget {
  private left: number
  constructor(limit = MAX_FLAT_EVENTS) {
    this.left = limit
  }
  take(n: number): void {
    this.left -= n
    if (this.left < 0) throw new EngineError("too_many_events")
  }
}

/** Mit Transponieren und Anschlag-Versatz, ohne den Zeitversatz der Spur (`delay_ms`). Stumme Blöcke fehlen. */
export function placeTrack(patterns: Song["patterns"], track: MidiTrack, budget: Budget): PlacedTrack {
  const out: PlacedTrack = { notes: [], events: [] }
  for (const part of track.parts) {
    const pattern = patterns[part.pattern_id]
    if (!pattern || part.mute || pattern.length < 1) continue
    const partEnd = part.tick_start + part.length
    eachRepeat(part, pattern, budget, (base, from, to) => {
      for (const [tick, duration, pitch, velocity] of pattern.notes) {
        if (tick < from || tick >= to) continue
        const transposed = pitch + track.transpose
        if (transposed < 0 || transposed > 127) continue
        out.notes.push({
          start: base + tick,
          end: Math.min(base + tick + duration, partEnd),
          pitch: transposed,
          velocity: Math.min(127, Math.max(1, velocity + track.velocity_offset)),
        })
      }
      for (const event of pattern.events) {
        if (event[0] >= from && event[0] < to) out.events.push({ tick: base + event[0], event })
      }
    })
  }
  return out
}

/** Ruft `visit` je Durchlauf mit dem Pattern-Anfang im Song und dem hörbaren Ausschnitt des Patterns auf. */
export function eachRepeat(
  part: Part, pattern: Pattern, budget: Budget, visit: (base: number, from: number, to: number) => void,
): void {
  const size = pattern.notes.length + pattern.events.length
  if (size === 0) return
  const offset = part.offset % pattern.length
  const rounds = Math.ceil((part.length + offset) / pattern.length)
  // Ganze Durchläufe zählen sofort. Von angeschnittenen (höchstens der erste und der letzte) zählt, was klingt: Sonst
  // ließe sich ein langes Pattern nach vielen Schnitten nicht mehr abspielen.
  const whole = (round: number) => (round > 0 || offset === 0) && part.length + offset >= (round + 1) * pattern.length
  const cut = (whole(0) ? 0 : 1) + (rounds > 1 && !whole(rounds - 1) ? 1 : 0)
  budget.take((rounds - cut) * size)
  for (let round = 0; round < rounds; round++) {
    const skipped = round * pattern.length
    const from = round === 0 ? offset : 0
    const to = Math.min(pattern.length, part.length + offset - skipped)
    if (!whole(round)) {
      const sounds = ([tick]: Note | MidiEvent) => tick >= from && tick < to
      budget.take(pattern.notes.filter(sounds).length + pattern.events.filter(sounds).length)
    }
    visit(part.tick_start - offset + skipped, from, to)
  }
}
