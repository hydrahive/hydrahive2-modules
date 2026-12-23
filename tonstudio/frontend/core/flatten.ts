// Song als Ereignisliste je MIDI-Spur in Sekunden, für Wiedergabe und Offline-Render. Reine Funktion.
// Blöcke und Wiederholungen schreibt place.ts aus, hier kommen Tempo, Zeitversatz und Reihenfolge dazu.
import type { MidiEvent, MidiTrack, Song } from "../types"
import { Budget, MAX_FLAT_EVENTS, placeTrack, type PlacedNote } from "./place"
import { tempoClock, type TempoClock } from "./time"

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
  const placed = placeTrack(song.patterns, track, budget)
  const out = placed.events.map(({ tick, event }): FlatEvent => ({ time: at(tick), type: "event", event }))
  const pitches = new Map<number, PlacedNote[]>()
  for (const note of placed.notes) {
    const list = pitches.get(note.pitch)
    if (list) list.push(note)
    else pitches.set(note.pitch, [note])
  }
  for (const [pitch, notes] of pitches) addNotes(out, pitch, notes, at)
  // Die Sortierung ist stabil: Gleichzeitige Regler bleiben in der Reihenfolge des Patterns (Bank vor Programm).
  return out.sort((a, b) => a.time - b.time || RANK[a.type] - RANK[b.type])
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
