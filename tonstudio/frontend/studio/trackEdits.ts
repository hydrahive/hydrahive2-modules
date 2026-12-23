// Änderungen an einer Spur als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song zurück.
// Alle anderen Spuren und die Patterns bleiben dieselben Objekte, damit die Oberfläche nur die eine Zeile neu zeichnet.
import type { Instrument, Song, Track } from "../types"

/** Grenzen aus backend/song_model_midi.py. Ab `GAIN_MIN` ist die Spur für den Klangmotor stumm. */
export const GAIN_MIN = -60
export const GAIN_MAX = 24

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const round = (value: number, steps: number) => Math.round(value * steps) / steps || 0      // nie −0

function editTrack(song: Song, id: string, patch: (track: Track) => Partial<Track>): Song {
  const track = song.tracks.find((t) => t.id === id)
  if (!track) return song
  const next = patch(track)
  const changed = (Object.keys(next) as (keyof Track)[]).some((field) => next[field] !== track[field])
  return changed ? { ...song, tracks: song.tracks.map((t) => (t === track ? ({ ...t, ...next } as Track) : t)) } : song
}

export const setGain = (song: Song, id: string, db: number) =>
  Number.isFinite(db) ? editTrack(song, id, () => ({ gain_db: round(clamp(db, GAIN_MIN, GAIN_MAX), 10) })) : song

export const setPan = (song: Song, id: string, pan: number) =>
  Number.isFinite(pan) ? editTrack(song, id, () => ({ pan: round(clamp(pan, -1, 1), 100) })) : song

export const toggleMute = (song: Song, id: string) => editTrack(song, id, (t) => ({ mute: !t.mute }))
export const toggleSolo = (song: Song, id: string) => editTrack(song, id, (t) => ({ solo: !t.solo }))

export type SoundChoice = Pick<Instrument, "soundfont" | "bank" | "program" | "drums">

/** Klang oder Schlagzeug-Kit einer Klangbank. Bank, Programm und Schlagzeug gelten nur zusammen. */
export function setSound(song: Song, id: string, { soundfont, bank, program, drums }: SoundChoice): Song {
  return editTrack(song, id, (t) => {
    if (t.kind !== "midi") return {}
    const old = t.instrument
    if (old.soundfont === soundfont && old.bank === bank && old.program === program && old.drums === drums) return {}
    return { instrument: { ...old, soundfont, bank, program, drums } }
  })
}
