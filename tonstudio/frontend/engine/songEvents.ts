// Ereignislisten eines Songs für den Ablaufplaner. Der Song ist unveränderlich: Was dieselben Objekte benutzt, wird
// nicht neu ausgeschrieben. So kostet ein Zug am Lautstärke-Regler auch bei 15.000 Noten nichts.
import { flattenSong, type FlatEvent } from "../core/flatten"
import { MAX_FLAT_EVENTS } from "../core/place"
import { tempoClock, type TempoClock } from "../core/time"
import { curvesEnd } from "../edit/automationLine"
import { clipEnd } from "../edit/clipTime"
import type { MidiTrack, Song } from "../types"
import type { LaneInput } from "./lane"

interface Entry {
  /** Alles, wovon die Liste abhängt */
  inputs: unknown[]
  events: FlatEvent[]
  /** Noten und Regler, wie `flattenSong` sie zählt */
  size: number
}

export interface SongEvents {
  tracks: LaneInput[]
  clock: TempoClock
  /** Songende in Ticks: das Ende des letzten Blocks oder Clips. Bewegt sich eine Kurve danach noch, etwa beim Ausblenden im Hall, ihr Ende. */
  endTick: number
}

export class SongEventCache {
  private entries = new Map<string, Entry>()
  private tempo: unknown[] | null = null
  private clock: TempoClock = tempoClock([])

  read(song: Song): SongEvents {
    const tempo = song.tempo_map.flatMap((p) => [p.tick, p.bpm, !!p.ramp])
    if (!this.tempo || !same(this.tempo, tempo)) {
      this.clock = tempoClock(song.tempo_map)
      this.entries.clear()
      this.tempo = tempo
    }
    const fresh = new Map<string, Entry>()
    let left = MAX_FLAT_EVENTS
    let endTick = 0
    const tracks = song.tracks.filter((t): t is MidiTrack => t.kind === "midi").map((t): LaneInput => {
      // Von den Samples zählt hier nur, welche Tonhöhen eines haben. Ihre Einstellungen gelten beim nächsten Anschlag.
      const inputs = [t.parts, t.transpose, t.velocity_offset, Object.keys(t.pads ?? {}).join(), ...t.parts.map((p) => song.patterns[p.pattern_id])]
      let entry = this.entries.get(t.id)
      if (!entry || !same(entry.inputs, inputs)) {
        const [{ events }] = flattenSong({ ...song, tracks: [{ ...t, delay_ms: 0 }] }, left)
        entry = { inputs, events, size: events.filter((e) => e.type !== "off").length }
      }
      left -= entry.size
      fresh.set(t.id, entry)
      for (const p of t.parts) endTick = Math.max(endTick, p.tick_start + p.length)
      return { trackId: t.id, events: entry.events, delay: t.delay_ms / 1000 }
    })
    for (const t of song.tracks) if (t.kind === "audio") for (const c of t.clips) endTick = Math.max(endTick, Math.ceil(this.clock.toTicks(clipEnd(c))))
    if (endTick > 0) endTick = Math.max(endTick, curvesEnd(song))
    this.entries = fresh
    return { tracks, clock: this.clock, endTick }
  }
}

function same(a: readonly unknown[], b: readonly unknown[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}
