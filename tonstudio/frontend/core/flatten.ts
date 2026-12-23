// Schreibt einen Song als Ereignisliste je MIDI-Spur aus: Blöcke, Wiederholungen, Versatz, Transponieren. Reine Funktion.
// Wiedergabe und Offline-Render benutzen dieselbe Liste. Zusätze einer Note (Wahrscheinlichkeit, Wirbel, Verschiebung)
// und Swing kommen in Paket E, bis dahin klingt die Note normal.
import { EngineError } from "../engine/errors"
import type { MidiEvent, MidiTrack, Part, Pattern, Song } from "../types"
import { tempoClock, type TempoClock } from "./time"

/** Noten und Regler-Ereignisse zusammen. Doppelt so viel, wie ein Song selbst höchstens enthält (Backend-Grenzen). */
export const MAX_FLAT_EVENTS = 600_000

/** Zeiten in Sekunden ab Songanfang */
export type FlatEvent =
  | { time: number; type: "on"; pitch: number; velocity: number }
  | { time: number; type: "off"; pitch: number }
  | { time: number; type: "event"; event: MidiEvent }

export interface TrackEvents {
  trackId: string
  /** Aufsteigend nach Zeit. Zur selben Zeit: Noten-Ende, Regler, Noten-Anfang. */
  events: FlatEvent[]
}

const RANK = { off: 0, event: 1, on: 2 }

interface PlacedNote {
  start: number
  end: number
  velocity: number
}

/** Zählt jedes ausgeschriebene Element, bevor es entsteht: So bricht ein riesiger Block sofort ab. */
class Budget {
  private left: number
  constructor(limit: number) {
    this.left = limit
  }
  take(n: number): void {
    this.left -= n
    if (this.left < 0) throw new EngineError("too_many_events")
  }
}

export function flattenSong(song: Song, limit = MAX_FLAT_EVENTS): TrackEvents[] {
  const clock = tempoClock(song.tempo_map)
  const budget = new Budget(limit)
  return song.tracks
    .filter((t): t is MidiTrack => t.kind === "midi")
    .map((t) => ({ trackId: t.id, events: flattenTrack(song, t, clock, budget) }))
}

function flattenTrack(song: Song, track: MidiTrack, clock: TempoClock, budget: Budget): FlatEvent[] {
  const shift = track.delay_ms / 1000
  // Vor dem Songanfang gibt es nichts: Ein negativer Versatz staucht höchstens die ersten Noten an den Anfang.
  const at = (tick: number) => Math.max(0, clock.toSeconds(tick) + shift)
  const out: FlatEvent[] = []
  const pitches = new Map<number, PlacedNote[]>()

  for (const part of track.parts) {
    const pattern = song.patterns[part.pattern_id]
    if (!pattern || part.mute || pattern.length < 1) continue
    const partEnd = part.tick_start + part.length
    eachRepeat(part, pattern, budget, (base, from, to) => {
      for (const [tick, duration, pitch, velocity] of pattern.notes) {
        if (tick < from || tick >= to) continue
        const transposed = pitch + track.transpose
        if (transposed < 0 || transposed > 127) continue
        const list = pitches.get(transposed) ?? []
        pitches.set(transposed, list)
        list.push({
          start: base + tick,
          end: Math.min(base + tick + duration, partEnd),
          velocity: Math.min(127, Math.max(1, velocity + track.velocity_offset)),
        })
      }
      for (const event of pattern.events) {
        if (event[0] >= from && event[0] < to) out.push({ time: at(base + event[0]), type: "event", event })
      }
    })
  }
  for (const [pitch, notes] of pitches) addNotes(out, pitch, notes, at)
  // Die Sortierung ist stabil: Gleichzeitige Regler bleiben in der Reihenfolge des Patterns (Bank vor Programm).
  return out.sort((a, b) => a.time - b.time || RANK[a.type] - RANK[b.type])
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

/**
 * Noten einer Tonhöhe. MIDI kennt je Taste nur an oder aus: Überlappen sich zwei, endet die frühere beim Anfang der
 * späteren, sonst schneidet ihr Ende die neue Note ab. Beginnen zwei gleichzeitig, bleibt die längere und die lautere.
 */
function addNotes(out: FlatEvent[], pitch: number, notes: PlacedNote[], at: (tick: number) => number): void {
  notes.sort((a, b) => a.start - b.start)
  const single: PlacedNote[] = []
  for (const note of notes) {
    const last = single[single.length - 1]
    if (last && last.start === note.start) {
      last.end = Math.max(last.end, note.end)
      last.velocity = Math.max(last.velocity, note.velocity)
      continue
    }
    if (last) last.end = Math.min(last.end, note.start)
    single.push(note)
  }
  for (const { start, end, velocity } of single) {
    const [on, off] = [at(start), at(end)]
    if (off <= on) continue
    out.push({ time: on, type: "on", pitch, velocity }, { time: off, type: "off", pitch })
  }
}
