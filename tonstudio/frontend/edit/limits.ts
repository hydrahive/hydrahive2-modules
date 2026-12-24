// Grenzen aus backend/song_model.py und Aufräumen unbenutzter Patterns.
import type { MidiTrack, SlotName, Song, Track } from "../types"
import { EditError, type EditLimit } from "./errors"

/** Letzter Tick im Song (MAX_TICK in backend/song_model_midi.py) */
export const MAX_TICK = 1_000_000_000
export const LIMITS: Record<EditLimit, number> = {
  parts: 2_000, patterns: 5_000, notes: 100_000, events: 200_000,
  tracks: 64, sections: 200, clips: 5_000, points: 20_000, loose: 4_000_000, ticks: MAX_TICK, curve: 10_000, automation: 50_000,
  mixes: 32, mix_points: 100_000,
}

/** Pattern-Plätze einer MIDI-Spur (SlotName in backend/song_model_midi.py) */
export const SLOTS: readonly SlotName[] = ["A", "B", "C", "D", "E", "F", "G", "H"]

/** Bei jeder Änderung gezählt. `loose` und `ticks` prüft nur, wer Texte verdoppelt oder den Song verlängert. */
type Counted = Exclude<EditLimit, "loose" | "ticks">

const partsOf = (song: Song) => song.tracks.flatMap((t) => (t.kind === "midi" ? t.parts : []))

function exceeded(song: Song): EditLimit | undefined {
  const patterns = Object.values(song.patterns)
  const lengths = (all: readonly { automation?: { points: unknown[] }[] }[]) => all.flatMap((x) => (x?.automation ?? []).map((c) => c.points.length))
  const curves = lengths([...song.tracks, ...(song.groups ?? []), song.master])
  const mixed = lengths((song.mixes ?? []).flatMap((m) => [...Object.values(m.tracks), ...Object.values(m.groups), m.master]))
  const count: Record<Counted, number> = {
    parts: partsOf(song).length,
    patterns: patterns.length,
    notes: patterns.reduce((n, p) => n + p.notes.length, 0),
    events: patterns.reduce((n, p) => n + p.events.length, 0),
    tracks: song.tracks.length,
    sections: song.sections.length,
    clips: song.tracks.reduce((n, t) => n + (t.kind === "audio" ? t.clips.length : 0), 0),
    curve: [...curves, ...mixed].reduce((n, points) => Math.max(n, points), 0),
    automation: curves.reduce((n, points) => n + points, 0),
    mixes: song.mixes?.length ?? 0,
    mix_points: mixed.reduce((n, points) => n + points, 0),
    points: Math.max(song.chords.length, song.tempo_map.length, song.signature_map.length),
  }
  return (Object.keys(count) as Counted[]).find((k) => count[k] > LIMITS[k])
}

/** Patterns einer Spur, je Block und je Platz einmal genannt */
export const patternsOf = (track: Track): string[] =>
  track.kind === "midi" ? [...track.parts.map((p) => p.pattern_id), ...Object.values(track.slots ?? {})] : []

/** Dieselben Plätze mit anderen Patterns */
export const mapSlots = (slots: NonNullable<MidiTrack["slots"]>, target: (id: string) => string): NonNullable<MidiTrack["slots"]> =>
  Object.fromEntries(Object.entries(slots).map(([slot, id]) => [slot, target(id)]))

/** Wie viele Blöcke und Plätze ein Pattern benutzen */
export function patternUsers(song: Song): Map<string, number> {
  const users = new Map<string, number>()
  for (const t of song.tracks) for (const id of patternsOf(t)) users.set(id, (users.get(id) ?? 0) + 1)
  return users
}

/** Entfernt Patterns, die in keinem Block und auf keinem Platz mehr stehen. */
export function dropUnusedPatterns(song: Song): Song {
  const used = patternUsers(song)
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

/** Frei geformte Teile (Liedtext, Texte, Effekte) so gezählt wie im Backend: als JSON in UTF-8 */
export function withinLooseLimit(song: Song): Song {
  const loose = [song.lyrics, song.score, song.tracks.map((t) => [t.inserts, t.sends]),
    ...(song.mixes ?? []).flatMap((m) => [...Object.values(m.tracks), ...Object.values(m.groups)].map((c) => c.sends ?? {}))]
  if (new TextEncoder().encode(JSON.stringify(loose)).length > LIMITS.loose) throw new EditError("loose", LIMITS.loose)
  return song
}
