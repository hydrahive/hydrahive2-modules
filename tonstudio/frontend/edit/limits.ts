// Grenzen aus backend/song_model.py und Aufräumen unbenutzter Patterns.
import type { Song } from "../types"
import { EditError, type EditLimit } from "./errors"

/** Letzter Tick im Song (MAX_TICK in backend/song_model_midi.py) */
export const MAX_TICK = 1_000_000_000
export const LIMITS: Record<EditLimit, number> = { parts: 2_000, patterns: 5_000, notes: 100_000, events: 200_000 }

const partsOf = (song: Song) => song.tracks.flatMap((t) => (t.kind === "midi" ? t.parts : []))

function exceeded(song: Song): EditLimit | undefined {
  const patterns = Object.values(song.patterns)
  const count: Record<EditLimit, number> = {
    parts: partsOf(song).length,
    patterns: patterns.length,
    notes: patterns.reduce((n, p) => n + p.notes.length, 0),
    events: patterns.reduce((n, p) => n + p.events.length, 0),
  }
  return (Object.keys(LIMITS) as EditLimit[]).find((k) => count[k] > LIMITS[k])
}

/** Entfernt Patterns, die kein Block mehr benutzt. */
export function dropUnusedPatterns(song: Song): Song {
  const used = new Set(partsOf(song).map((p) => p.pattern_id))
  const all = Object.entries(song.patterns)
  const kept = all.filter(([id]) => used.has(id))
  return kept.length === all.length ? song : { ...song, patterns: Object.fromEntries(kept) }
}

/** Der Song, wenn er in die Grenzen passt. Reicht der Platz nicht, gehen zuerst unbenutzte Patterns. */
export function withinLimits(song: Song): Song {
  if (!exceeded(song)) return song
  const tidy = dropUnusedPatterns(song)
  const code = exceeded(tidy)
  if (code) throw new EditError(code, LIMITS[code])
  return tidy
}
