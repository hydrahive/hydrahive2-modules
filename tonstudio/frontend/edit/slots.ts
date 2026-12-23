// Pattern-Plätze A bis H einer MIDI-Spur als reine Funktionen für `useStudio.change`, Regeln wie in parts.ts. Ein Platz
// zeigt auf ein Pattern im Song. Blöcke mit demselben Pattern sind Geister-Kopien davon. Wer einen belegten Platz neu
// belegt, ändert die Blöcke im Song nicht: Sie behalten das alte Pattern. Unbekannte Spuren, Plätze und Patterns ändern nichts.
import { PPQ } from "../core/time"
import type { MidiTrack, Pattern, SlotName, Song, Track } from "../types"
import { fill, MAX_STEPS, MIN_STEPS, variation } from "./beat"
import { SLOTS, withinLimits } from "./limits"
import type { NoteEdit } from "./noteList"
import { freshPatternIds, isMidi } from "./parts"

const isSlot = (slot: string): slot is SlotName => (SLOTS as readonly string[]).includes(slot)
const midiTrack = (song: Song, id: string): MidiTrack | undefined => song.tracks.filter(isMidi).find((t) => t.id === id)
const swap = (song: Song, track: MidiTrack, next: MidiTrack): Song => ({ ...song, tracks: song.tracks.map((t) => (t === track ? next : t)) })

/** Pattern auf einem Platz */
function patternAt(song: Song, track: MidiTrack | undefined, slot: SlotName): Pattern | undefined {
  const id = isSlot(slot) ? track?.slots?.[slot] : undefined
  return id === undefined ? undefined : song.patterns[id]
}

/** Platz, auf dem ein Pattern liegt. Liegt es auf mehreren, der erste. */
export const slotOf = (track: Track, patternId: string): SlotName | undefined =>
  track.kind === "midi" ? SLOTS.find((slot) => track.slots?.[slot] === patternId) : undefined

/** Legt ein vorhandenes Pattern auf einen Platz. Blöcke, die es benutzen, bleiben damit verbunden. */
export function assignSlot(song: Song, trackId: string, slot: SlotName, patternId: string): Song {
  const track = midiTrack(song, trackId)
  if (!track || !isSlot(slot) || !Object.hasOwn(song.patterns, patternId) || track.slots?.[slot] === patternId) return song
  const all = { ...track.slots, [slot]: patternId }
  // Immer in der Reihenfolge A bis H
  return swap(song, track, { ...track, slots: Object.fromEntries(SLOTS.filter((s) => all[s] !== undefined).map((s) => [s, all[s]])) })
}

/** Leert einen Platz. Blöcke mit seinem Pattern bleiben, sonst liegt es im Song, bis `dropUnusedPatterns` aufräumt. */
export function clearSlot(song: Song, trackId: string, slot: SlotName): Song {
  const track = midiTrack(song, trackId)
  if (!track?.slots || !isSlot(slot) || track.slots[slot] === undefined) return song
  const { slots: { [slot]: _, ...left }, ...rest } = track
  return swap(song, track, Object.keys(left).length > 0 ? { ...rest, slots: left } : rest)
}

function putPattern(song: Song, trackId: string, slot: SlotName, pattern: Pattern): Song {
  if (!isSlot(slot)) return song
  const id = freshPatternIds(song)()
  return withinLimits(assignSlot({ ...song, patterns: { ...song.patterns, [id]: pattern } }, trackId, slot, id))
}

/** Kopiert auf einen anderen Platz, als eigenes Pattern. Ein leerer Platz ändert nichts. */
export function copySlot(song: Song, trackId: string, from: SlotName, to: SlotName): Song {
  const pattern = patternAt(song, midiTrack(song, trackId), from)
  return !pattern || from === to ? song : putPattern(song, trackId, to, { ...pattern })
}

/** Neues Pattern aus geänderten Noten. Hat die Funktion nichts zu ändern, bleibt auch der Song, wie er ist. */
function deriveSlot(song: Song, trackId: string, from: SlotName, to: SlotName, edit: (pattern: Pattern) => NoteEdit): Song {
  const pattern = patternAt(song, midiTrack(song, trackId), from)
  if (!pattern) return song
  const { notes } = edit(pattern)
  return notes === pattern.notes ? song : putPattern(song, trackId, to, { ...pattern, notes: [...notes] })
}

/** Variante eines Platzes als eigenes Pattern, siehe `variation`. `from` und `to` dürfen gleich sein. Nur für Schlagzeug-Patterns. */
export const varySlot = (song: Song, trackId: string, from: SlotName, to: SlotName, seed: number, amount: number): Song =>
  deriveSlot(song, trackId, from, to, (pattern) => variation(pattern, seed, amount))

/** Platz mit Übergang am Ende als eigenes Pattern, siehe `fill`. Sonst wie `varySlot`. */
export const fillSlot = (song: Song, trackId: string, from: SlotName, to: SlotName, seed: number): Song =>
  deriveSlot(song, trackId, from, to, (pattern) => fill(pattern, seed))

/** Leeres Pattern auf einem freien Platz, einen Takt lang. Es gilt die Taktart am Songanfang. Ein belegter Platz bleibt. */
export function newSlot(song: Song, trackId: string, slot: SlotName): Song {
  const track = midiTrack(song, trackId)
  if (!track || track.slots?.[slot] !== undefined) return song
  const { num, den } = song.signature_map[0]
  const beat = (PPQ * 4) / den
  return putPattern(song, trackId, slot, {
    name: track.name, kind: track.instrument.drums ? "drums" : "notes", length: num * beat, grid: { steps: stepsFor(num, beat), swing: 0 }, notes: [], events: [],
  })
}

/** Sechzehntel, solange der Beatcomputer so viele Schritte anbietet. Jede Zählzeit hat gleich viele. */
function stepsFor(beats: number, beat: number): number {
  let each = Math.max(1, beat / (PPQ / 4))
  while (beats * each < MIN_STEPS) each *= 2
  while (beats * each > MAX_STEPS && each > 1) each /= 2
  return beats * each
}
