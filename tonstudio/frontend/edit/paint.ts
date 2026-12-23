// Neuen leeren Block malen, als reine Funktion für `useStudio.change`. Regeln wie in parts.ts.
import type { MidiTrack, Part, Pattern, Song } from "../types"
import { MAX_TICK, withinLimits } from "./limits"
import { clamp, endOf, freshPartIds, freshPatternIds, isMidi, whole } from "./parts"
import { isStatePart } from "./seamState"

export interface Stroke {
  /** Wo der Stift angesetzt hat. Er bleibt in der Lücke um diese Stelle. */
  at: number
  from: number
  to: number
}

/**
 * Leerer Block mit eigenem Pattern, so lang wie der Strich. Vorhandene Blöcke derselben Spur begrenzen ihn: Übereinander
 * lägen sie sonst unsichtbar. Auf einem Block oder einer Audiospur geschieht nichts.
 */
export function paintPart(song: Song, trackId: string, stroke: Stroke): Song {
  const track = song.tracks.find((t) => t.id === trackId)
  if (!track || !isMidi(track) || ![stroke.at, stroke.from, stroke.to].every(Number.isFinite)) return song
  const [low, high] = gapAt(song, track, stroke.at)
  const from = clamp(whole(stroke.from), low, high)
  const to = clamp(whole(stroke.to), low, high)
  if (to <= from) return song
  const pattern_id = freshPatternIds(song)()
  const { drums } = track.instrument
  const pattern: Pattern = {
    name: track.name, kind: drums ? "drums" : "notes", length: to - from, grid: { steps: 16, swing: 0 }, notes: [], events: [],
  }
  const part: Part = { id: freshPartIds(song)(), pattern_id, tick_start: from, length: to - from, offset: 0, mute: false }
  // Hinten anfügen: Stand-Blöcke des Songablaufs müssen vorn bleiben.
  const tracks = song.tracks.map((t) => (t === track ? { ...track, parts: [...track.parts, part] } : t))
  return withinLimits({ ...song, patterns: { ...song.patterns, [pattern_id]: pattern }, tracks })
}

/** Freier Platz um eine Stelle, leer auf einem Block */
function gapAt(song: Song, track: MidiTrack, at: number): [from: number, to: number] {
  let low = 0
  let high = MAX_TICK
  for (const p of track.parts) {
    if (isStatePart(song.patterns, p)) continue
    if (p.tick_start > at) high = Math.min(high, p.tick_start)
    else low = Math.max(low, endOf(p))
  }
  return low > at ? [0, 0] : [low, high]
}
