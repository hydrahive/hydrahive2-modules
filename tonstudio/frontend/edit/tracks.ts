// Spuren anlegen, ordnen und löschen als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe
// Song zurück, unberührte Spuren bleiben dieselben Objekte. Lautstärke, Stumm, Klang usw. stehen in studio/trackEdits.ts.
import type { AudioTrack, MidiTrack, Pattern, Song, Track } from "../types"
import { CUT, isCut } from "./arrange"
import { withinLimits, withinLooseLimit } from "./limits"
import { clamp, freshIds, isMidi } from "./parts"
import { isStateId, STATE } from "./seamState"

/** Grenze aus backend/song_model_midi.py, in Zeichen, nicht in UTF-16-Einheiten */
const MAX_NAME = 120
const COLOR = /^#[0-9a-f]{6}$/i
const shortName = (name: string) => [...name].slice(0, MAX_NAME).join("")
const freshTrackIds = (song: Song) => freshIds("t", song.tracks.map((t) => t.id))

export interface NewTrack {
  kind: "midi" | "drums" | "audio"
  name?: string
  /** Platz in der Liste, sonst am Ende */
  index?: number
}

/** Neue leere Spur mit dem ersten Klang der mitgelieferten Klangbank. `drums` ist eine MIDI-Spur mit Schlagzeug. */
export function addTrack(song: Song, { kind, name = "", index = song.tracks.length }: NewTrack): Song {
  const base = {
    id: freshTrackIds(song)(), name: shortName(name), color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [],
  }
  const drums = kind === "drums"
  const track: Track = kind === "audio"
    ? { ...base, kind: "audio", role: "full", clips: [] } satisfies AudioTrack
    : {
        ...base, kind: "midi", role: drums ? "drums" : "other", transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [],
        instrument: { soundfont: "builtin", bank: 0, program: 0, drums, drum_map: "gm" },
      } satisfies MidiTrack
  return withinLimits({ ...song, tracks: insert(song.tracks, track, index) })
}

function insert(tracks: Track[], track: Track, index: number): Track[] {
  const place = Number.isFinite(index) ? clamp(Math.round(index), 0, tracks.length) : tracks.length
  return [...tracks.slice(0, place), track, ...tracks.slice(place)]
}

function patchTrack(song: Song, id: string, patch: Partial<Pick<Track, "name" | "color">>): Song {
  const track = song.tracks.find((t) => t.id === id)
  if (!track || (Object.keys(patch) as (keyof typeof patch)[]).every((k) => patch[k] === track[k])) return song
  return { ...song, tracks: song.tracks.map((t) => (t === track ? { ...t, ...patch } : t)) }
}

export const renameTrack = (song: Song, id: string, name: string): Song => patchTrack(song, id, { name: shortName(name) })

/** „#rrggbb“ oder `null` für die automatische Farbe. Andere Angaben ändern nichts. */
export const setTrackColor = (song: Song, id: string, color: string | null): Song =>
  color === null || COLOR.test(color) ? patchTrack(song, id, { color }) : song

/** `index`: Platz in der Liste nach dem Verschieben */
export function moveTrack(song: Song, id: string, index: number): Song {
  const from = song.tracks.findIndex((t) => t.id === id)
  if (from < 0 || !Number.isFinite(index)) return song
  const tracks = insert(song.tracks.filter((_, i) => i !== from), song.tracks[from], index)
  return tracks[from] === song.tracks[from] ? song : { ...song, tracks }
}

/**
 * Kopie mit Inhalt und allen Einstellungen direkt darunter. Sie bekommt eigene Patterns, Geister-Kopien innerhalb der
 * Spur bleiben untereinander verbunden. `ghost`: Beide Spuren benutzen dieselben Patterns.
 */
export function duplicateTrack(song: Song, id: string, ghost = false): Song {
  const index = song.tracks.findIndex((t) => t.id === id)
  if (index < 0) return song
  const track = song.tracks[index]
  const taken = song.tracks.flatMap((t) => (isMidi(t) ? t.parts : t.clips).map((x) => x.id))
  const plain = freshIds(isMidi(track) ? "b" : "c", taken)
  const cut = freshIds(CUT, taken)
  const state = freshIds(STATE, taken)
  const withId = <T extends { id: string }>(item: T): T => ({ ...item, id: isCut(item.id) ? cut() : isStateId(item.id) ? state() : plain() })
  const head = { id: freshTrackIds(song)(), name: copyName(song, track.name) }
  let patterns = song.patterns
  let copy: Track
  if (!isMidi(track)) copy = { ...track, ...head, clips: track.clips.map(withId) }
  else {
    const newPattern = freshIds("p", Object.keys(song.patterns))
    const own = new Map<string, string>()
    if (!ghost) for (const p of track.parts) if (!own.has(p.pattern_id)) own.set(p.pattern_id, newPattern())
    const added = [...own].map(([from, to]): [string, Pattern] => [to, { ...song.patterns[from] }])
    if (added.length > 0) patterns = { ...song.patterns, ...Object.fromEntries(added) }
    copy = { ...track, ...head, parts: track.parts.map((p) => ({ ...withId(p), pattern_id: own.get(p.pattern_id) ?? p.pattern_id })) }
  }
  return withinLooseLimit(withinLimits({ ...song, patterns, tracks: insert(song.tracks, copy, index + 1) }))
}

/** „Bass“ → „Bass 2“, „Bass 2“ → „Bass 3“. Ohne Namen bleibt es dabei. */
function copyName(song: Song, name: string): string {
  if (!name) return name
  const names = new Set(song.tracks.map((t) => t.name))
  const stem = name.replace(/ \d{1,3}$/, "")
  for (let n = 2; ; n++) {
    const next = `${[...stem].slice(0, MAX_NAME - 5).join("")} ${n}`
    if (!names.has(next)) return next
  }
}

/** Löscht eine Spur. Ihre Patterns bleiben wie bei `deleteParts`, bis `dropUnusedPatterns` aufräumt. */
export const deleteTrack = (song: Song, id: string): Song =>
  song.tracks.some((t) => t.id === id) ? { ...song, tracks: song.tracks.filter((t) => t.id !== id) } : song

/** IDs der Spuren, die es vorher nicht gab, zum Auswählen nach Anlegen oder Duplizieren */
export function addedTracks(before: Song, after: Song): string[] {
  const old = new Set(before.tracks.map((t) => t.id))
  return after.tracks.filter((t) => !old.has(t.id)).map((t) => t.id)
}
