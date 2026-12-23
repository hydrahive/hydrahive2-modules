// Grenzen aus backend/song_model.py und Aufräumen unbenutzter Patterns.
import type { SlotName, Song } from "../types"
import { EditError, type EditLimit } from "./errors"

/** Letzter Tick im Song (MAX_TICK in backend/song_model_midi.py) */
export const MAX_TICK = 1_000_000_000
export const LIMITS: Record<EditLimit, number> = {
  parts: 2_000, patterns: 5_000, notes: 100_000, events: 200_000,
  tracks: 64, sections: 200, clips: 5_000, points: 20_000, loose: 4_000_000, ticks: MAX_TICK,
}

/** Pattern-Plätze einer MIDI-Spur (SlotName in backend/song_model_midi.py) */
export const SLOTS: readonly SlotName[] = ["A", "B", "C", "D", "E", "F", "G", "H"]

/** Bei jeder Änderung gezählt. `loose` und `ticks` prüft nur, wer Texte verdoppelt oder den Song verlängert. */
type Counted = Exclude<EditLimit, "loose" | "ticks">

const partsOf = (song: Song) => song.tracks.flatMap((t) => (t.kind === "midi" ? t.parts : []))

function exceeded(song: Song): EditLimit | undefined {
  const patterns = Object.values(song.patterns)
  const count: Record<Counted, number> = {
    parts: partsOf(song).length,
    patterns: patterns.length,
    notes: patterns.reduce((n, p) => n + p.notes.length, 0),
    events: patterns.reduce((n, p) => n + p.events.length, 0),
    tracks: song.tracks.length,
    sections: song.sections.length,
    clips: song.tracks.reduce((n, t) => n + (t.kind === "audio" ? t.clips.length : 0), 0),
    points: Math.max(song.chords.length, song.tempo_map.length, song.signature_map.length),
  }
  return (Object.keys(count) as Counted[]).find((k) => count[k] > LIMITS[k])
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

/** Frei geformte Teile (Liedtext, Texte, Effekte, Automation) so gezählt wie im Backend: als JSON in UTF-8 */
export function withinLooseLimit(song: Song): Song {
  const loose = [song.lyrics, song.score, song.tracks.map((t) => [t.inserts, t.automation, t.sends])]
  if (new TextEncoder().encode(JSON.stringify(loose)).length > LIMITS.loose) throw new EditError("loose", LIMITS.loose)
  return song
}
