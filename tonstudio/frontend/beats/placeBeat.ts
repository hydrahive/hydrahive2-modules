// Legt einen Start-Beat in einen Block. Reine Funktion für `useStudio.change`.
import { withinLimits } from "../edit/limits"
import { endOf, isMidi } from "../edit/parts"
import type { Part, Pattern, Song } from "../types"
import { beatPattern, type BeatId } from "./startBeats"

/** So lang wird der Block: Zeigte er genau einmal sein ganzes Pattern, passt er sich an, höchstens bis zum nächsten Block. */
function fitted(song: Song, part: Part, parts: readonly Part[], length: number): Part {
  const whole = part.offset === 0 && part.length === song.patterns[part.pattern_id].length
  if (!whole) return part.offset === 0 ? part : { ...part, offset: 0 }
  const next = Math.min(...parts.filter((p) => p !== part && p.tick_start >= endOf(part)).map((p) => p.tick_start))
  return { ...part, length: Math.max(part.length, Math.min(length, next - part.tick_start)) }
}

/** Noten und Raster vom Beat, Regler und Name vom alten Pattern */
function fresh(old: Pattern, id: BeatId, name: string): Pattern {
  const beat = beatPattern(id, old.name || name)
  return { ...beat, events: old.events.filter((e) => e[0] < beat.length) }
}

/** Wie `placeBeat`, für ein Pattern, das nur auf einem Platz liegt. Blöcke ändern sich nicht. */
export function fillWithBeat(song: Song, patternId: string, id: BeatId, name: string): Song {
  const old = song.patterns[patternId]
  return old ? withinLimits({ ...song, patterns: { ...song.patterns, [patternId]: fresh(old, id, name) } }) : song
}

/**
 * Ersetzt Noten und Raster des Patterns, das der Block zeigt. Regler, Name und Geister-Kopien bleiben, ein Pattern ohne
 * Namen bekommt `name`. Ein längerer Block wiederholt den Beat. Das Tempo des Songs ändert sich nicht.
 */
export function placeBeat(song: Song, partId: string, id: BeatId, name: string): Song {
  const track = song.tracks.filter(isMidi).find((t) => t.parts.some((p) => p.id === partId))
  const part = track?.parts.find((p) => p.id === partId)
  if (!track || !part) return song
  const old = song.patterns[part.pattern_id]
  const pattern = fresh(old, id, name)
  const next = fitted(song, part, track.parts, pattern.length)
  const tracks = song.tracks.map((t) => (t === track ? { ...track, parts: track.parts.map((p) => (p === part ? next : p)) } : t))
  return withinLimits({ ...song, tracks, patterns: { ...song.patterns, [part.pattern_id]: pattern } })
}
