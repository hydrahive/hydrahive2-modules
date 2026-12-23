// Änderungen an einer Spur als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song zurück.
// Alle anderen Spuren und die Patterns bleiben dieselben Objekte, damit die Oberfläche nur die eine Zeile neu zeichnet.
import { mapSlots, patternsOf } from "../edit/limits"
import type { Instrument, MidiEvent, MidiTrack, Song, Track } from "../types"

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

export const isFrozen = (track: Track | undefined): boolean => track?.kind === "midi" && track.frozen === true

/** Einfrieren oder auftauen. Eine Audiospur bleibt, wie sie ist. */
export function toggleFrozen(song: Song, id: string): Song {
  const track = song.tracks.find((t) => t.id === id)
  if (track?.kind !== "midi") return song
  const { frozen, ...rest } = track
  return { ...song, tracks: song.tracks.map((t) => (t !== track ? t : frozen ? rest : { ...rest, frozen: true })) }
}

/** Eingefrorene Spur, deren Noten, Blöcke, Klang, Samples oder Versatz sich zwischen zwei Ständen ändern */
export function frozenTouched(before: Song, after: Song): string | undefined {
  if (before.tracks === after.tracks && before.patterns === after.patterns) return undefined
  return before.tracks.find((a) => {
    const b = after.tracks.find((t) => t.id === a.id)
    if (a.kind !== "midi" || b?.kind !== "midi" || !a.frozen || !b.frozen) return false
    return a.parts !== b.parts || a.instrument !== b.instrument || a.transpose !== b.transpose || a.velocity_offset !== b.velocity_offset
      || a.delay_ms !== b.delay_ms || a.pads !== b.pads || a.parts.some((p) => before.patterns[p.pattern_id] !== after.patterns[p.pattern_id])
  })?.id
}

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

/** Patterns, die eine Spur in ihren Blöcken und auf ihren Plätzen benutzt */
const usedBy = (track: Track) => new Set(patternsOf(track))
const isProgram = (e: MidiEvent) => e[1] === "program"
/** Die Bankwahl (CC 0 und 32) wirkt nur zusammen mit einem Instrumentwechsel. */
const isSoundEvent = (e: MidiEvent) => isProgram(e) || (e[1] === "cc" && (e[2] === 0 || e[2] === 32))

/** So oft wechselt die Spur im Stück das Instrument (je Pattern einmal gezählt). */
export const soundChanges = (patterns: Song["patterns"], track: MidiTrack): number =>
  [...usedBy(track)].reduce((n, id) => n + (patterns[id]?.events.filter(isProgram).length ?? 0), 0)

/** Entfernt alle Instrumentwechsel einer Spur. Teilt sie ein Pattern mit einer anderen Spur, bekommt sie eine eigene Kopie. */
export function removeSoundChanges(song: Song, id: string): Song {
  const track = song.tracks.find((t) => t.id === id)
  if (track?.kind !== "midi") return song
  const others = new Set(song.tracks.filter((t) => t !== track).flatMap((t) => [...usedBy(t)]))
  const patterns = { ...song.patterns }
  const copies = new Map<string, string>()
  for (const old of usedBy(track)) {
    const pattern = patterns[old]
    if (!pattern?.events.some(isProgram)) continue
    let target = old
    if (others.has(old)) {
      for (let n = 2; patterns[target]; n++) target = `${old.slice(0, 50)}-${n}`
      copies.set(old, target)
    }
    patterns[target] = { ...pattern, events: pattern.events.filter((e) => !isSoundEvent(e)) }
  }
  if (Object.keys(patterns).every((k) => patterns[k] === song.patterns[k])) return song
  const next = { ...song, patterns }
  if (copies.size === 0) return next
  const target = (old: string) => copies.get(old) ?? old
  return editTrack(next, id, () => ({
    parts: track.parts.map((p) => ({ ...p, pattern_id: target(p.pattern_id) })), ...(track.slots && { slots: mapSlots(track.slots, target) }),
  }))
}
