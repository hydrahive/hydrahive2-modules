// Aufnahme vom Mikrofon als Clips auf einer Audiospur. Reine Funktionen für `useStudio.change`.
import type { Clip, Song } from "../types"
import { withinLimits } from "./limits"
import { freshIds } from "./parts"

export interface MicClip {
  source_rel: string
  /** Songstelle des Anfangs in Sekunden. Vor dem Songanfang fehlt das Stück davor. */
  second: number
  /** Länge der Datei in Sekunden */
  duration: number
}

/** So viel dürfen sich zwei Durchläufe überschneiden und gelten noch als nebeneinander */
const TOUCH_S = 0.05

/** Ist der letzte Durchlauf im Loop kürzer als dieser Anteil des vorigen, war er nur angefangen: Jemand hat kurz nach dem Sprung gestoppt. */
const BEGUN = 0.5

/**
 * Welche Durchläufe auf die Spur kommen: der letzte (oder der davor, wenn der letzte nur angefangen war), und von den früheren nur, was an einer anderen Stelle im Song liegt, etwa
 * nach einem Sprung. Was der Loop schon überspielt hat, bleibt draußen. `loopStart`: Songstelle in Sekunden, an der ein Durchlauf im
 * Loop beginnt. Wer selbst zurückspringt, will das neue Stück, auch wenn es kurz ist.
 */
export function roundsOnTrack(pieces: readonly { round: number; second: number; duration: number }[], loopStart?: number): Set<number> {
  const on = new Set<number>()
  const order = [...new Set(pieces.map((p) => p.round))].sort((a, b) => b - a)
  const span = (round: number) => {
    const own = pieces.filter((p) => p.round === round)
    return { from: Math.min(...own.map((p) => p.second)), length: own.reduce((sum, p) => sum + p.duration, 0) }
  }
  if (order.length > 1 && loopStart !== undefined) {
    const [last, before] = [span(order[0]), span(order[1])]
    const again = Math.abs(last.from - loopStart) < TOUCH_S && before.from < loopStart + TOUCH_S && before.from + before.length > loopStart + last.length
    if (again && last.length < before.length * BEGUN) order.splice(0, 2, order[1], order[0])
  }
  for (const round of order) {
    const taken = pieces.filter((p) => on.has(p.round))
    const free = pieces.filter((p) => p.round === round)
      .every((p) => taken.every((t) => p.second + p.duration <= t.second + TOUCH_S || p.second >= t.second + t.duration - TOUCH_S))
    if (free) on.add(round)
  }
  return on
}

/** Legt die Dateien über das, was schon da ist. Ohne die Audiospur bleibt der Song derselbe. */
export function addMicClips(song: Song, trackId: string, files: readonly MicClip[]): Song {
  const track = song.tracks.find((t) => t.id === trackId)
  if (track?.kind !== "audio") return song
  const id = freshIds("c", song.tracks.flatMap((t) => (t.kind === "audio" ? t.clips : t.parts).map((x) => x.id)))
  const clips = files.filter((f) => f.second + f.duration > 0).map(({ source_rel, second, duration }): Clip => ({
    id: id(), source_rel, t_start: Math.max(0, second), src_start: Math.max(0, -second), src_end: duration, gain_db: 0, fade_in: 0, fade_out: 0,
  }))
  if (clips.length === 0) return song
  return withinLimits({ ...song, tracks: song.tracks.map((t) => (t === track ? { ...track, clips: [...track.clips, ...clips] } : t)) })
}
