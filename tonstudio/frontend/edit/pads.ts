// Eigene Samples je Tonhöhe einer MIDI-Spur als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe
// Song zurück, unberührte Spuren und Pads bleiben dieselben Objekte. Zahlen außerhalb der Grenzen gelten als die nächste
// erlaubte, unbrauchbare Angaben (keine Zahl, Ende vor Anfang, falsche Tonhöhe, leere Quelle) ändern nichts.
import type { MidiTrack, Pad, Song, Track } from "../types"
import { clamp, isMidi } from "./parts"

/** Grenzen aus backend/song_model_pad.py */
export const TUNE_MAX = 24
export const CHOKE_MAX = 8
export const PAD_GAIN_MIN = -60
export const PAD_GAIN_MAX = 24
const MAX_SOURCE = 500

/** Ein Sample, wie es in der Bibliothek liegt: ganz, unverändert, ohne Gruppe */
export const newPad = (source_rel: string): Pad => ({ source_rel, start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 })

const isPitch = (pitch: number) => Number.isInteger(pitch) && pitch >= 0 && pitch <= 127
const round = (value: number, steps: number) => Math.round(value * steps) / steps || 0      // nie −0
const FIELDS = ["source_rel", "start_s", "end_s", "tune", "gain_db", "pan", "choke"] as const

/** Pad einer Tonhöhe. Es zählt die der Note im Pattern, ohne `transpose` der Spur. */
export const padOf = (track: Track, pitch: number): Pad | undefined => (isMidi(track) && isPitch(pitch) ? track.pads?.[pitch] : undefined)

/** Dasselbe Pad mit erlaubten, gerundeten Werten: Millisekunden, Cent, Zehntel-Dezibel, Hundertstel. `null`: unbrauchbar. */
function allowed({ source_rel, start_s, end_s, tune, gain_db, pan, choke }: Pad): Pad | null {
  // Zeichen zählen wie der Server, nicht in UTF-16-Einheiten
  if (!source_rel || [...source_rel].length > MAX_SOURCE || ![start_s, end_s ?? 0, tune, gain_db, pan, choke].every(Number.isFinite)) return null
  const start = round(Math.max(0, start_s), 1000)
  const end = end_s === null ? null : round(end_s, 1000)
  if (end !== null && end <= start) return null
  return {
    source_rel, start_s: start, end_s: end, tune: round(clamp(tune, -TUNE_MAX, TUNE_MAX), 100),
    gain_db: round(clamp(gain_db, PAD_GAIN_MIN, PAD_GAIN_MAX), 10), pan: round(clamp(pan, -1, 1), 100), choke: clamp(Math.round(choke), 0, CHOKE_MAX),
  }
}

const midiTrack = (song: Song, id: string): MidiTrack | undefined => song.tracks.filter(isMidi).find((t) => t.id === id)
const swap = (song: Song, track: MidiTrack, next: MidiTrack): Song => ({ ...song, tracks: song.tracks.map((t) => (t === track ? next : t)) })

/** Legt ein Sample auf eine Tonhöhe und ersetzt, was dort liegt. */
export function setPad(song: Song, trackId: string, pitch: number, pad: Pad): Song {
  const track = midiTrack(song, trackId)
  const next = allowed(pad)
  if (!track || !isPitch(pitch) || !next) return song
  const old = track.pads?.[pitch]
  return old && FIELDS.every((f) => old[f] === next[f]) ? song : swap(song, track, { ...track, pads: { ...track.pads, [pitch]: next } })
}

/** Ändert einzelne Einstellungen. Ohne Pad auf der Tonhöhe ändert sich nichts. */
export function changePad(song: Song, trackId: string, pitch: number, part: Partial<Pad>): Song {
  const track = midiTrack(song, trackId)
  const old = track && padOf(track, pitch)
  return old ? setPad(song, trackId, pitch, { ...old, ...part }) : song
}

/** Nimmt das Sample weg, dann klingt wieder die Klangbank. Mit dem letzten verschwindet auch das Feld. */
export function clearPad(song: Song, trackId: string, pitch: number): Song {
  const track = midiTrack(song, trackId)
  if (!track?.pads || !padOf(track, pitch)) return song
  const { pads: { [pitch]: _, ...left }, ...rest } = track
  return swap(song, track, Object.keys(left).length > 0 ? { ...rest, pads: left } : rest)
}
