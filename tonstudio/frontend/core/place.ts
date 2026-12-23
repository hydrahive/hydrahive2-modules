// Schreibt Blöcke und Wiederholungen einer MIDI-Spur in Song-Ticks aus. Wiedergabe, Render und MIDI-Export benutzen
// denselben Code. Zusätze einer Note (Wahrscheinlichkeit, Wirbel, Verschiebung) und Swing kommen in Paket E, bis dahin
// zählt die Note normal.
import { EngineError } from "../engine/errors"
import type { MidiEvent, MidiTrack, Part, Pattern, Song } from "../types"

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
function eachRepeat(
  part: Part, pattern: Pattern, budget: Budget, visit: (base: number, from: number, to: number) => void,
): void {
  const size = pattern.notes.length + pattern.events.length
  if (size === 0) return
  const offset = part.offset % pattern.length
  const rounds = Math.ceil((part.length + offset) / pattern.length)
  // Auch Durchläufe zählen, in denen nur ein Teil des Patterns klingt: Sie kosten dieselbe Rechenzeit.
  budget.take(rounds * size)
  for (let round = 0; round < rounds; round++) {
    const skipped = round * pattern.length
    visit(
      part.tick_start - offset + skipped,
      round === 0 ? offset : 0,
      Math.min(pattern.length, part.length + offset - skipped),
    )
  }
}
