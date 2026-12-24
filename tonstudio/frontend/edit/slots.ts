// Pattern-Plätze A bis H einer MIDI-Spur als reine Funktionen für `useStudio.change`, Regeln wie in parts.ts. Ein Platz
// zeigt auf ein Pattern im Song. Blöcke mit demselben Pattern sind Geister-Kopien davon. Wer einen belegten Platz neu
// belegt, ändert die Blöcke im Song nicht: Sie behalten das alte Pattern. Unbekannte Spuren, Plätze und Patterns ändern nichts.
import { PPQ } from "../core/time"
import type { MidiTrack, Part, Pattern, SlotName, Song, Track } from "../types"
import { fill, MAX_STEPS, MIN_STEPS, variation } from "./beat"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK, SLOTS, withinLimits } from "./limits"
import type { NoteEdit } from "./noteList"
import { endOf, freshPartIds, freshPatternIds, isMidi, whole, wrap } from "./parts"
import { isStatePart } from "./seamState"

const isSlot = (slot: string): slot is SlotName => (SLOTS as readonly string[]).includes(slot)
const midiTrack = (song: Song, id: string): MidiTrack | undefined => song.tracks.filter(isMidi).find((t) => t.id === id)
const swap = (song: Song, track: MidiTrack, next: MidiTrack): Song => ({ ...song, tracks: song.tracks.map((t) => (t === track ? next : t)) })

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

/** Legt eine Kopie des Patterns als eigenes auf einen Platz. */
export function copyToSlot(song: Song, trackId: string, patternId: string, to: SlotName): Song {
  if (!midiTrack(song, trackId) || !Object.hasOwn(song.patterns, patternId)) return song
  return putPattern(song, trackId, to, { ...song.patterns[patternId] })
}

/** Kopiert auf einen anderen Platz, als eigenes Pattern. Ein leerer Platz ändert nichts. */
export function copySlot(song: Song, trackId: string, from: SlotName, to: SlotName): Song {
  const id = isSlot(from) ? midiTrack(song, trackId)?.slots?.[from] : undefined
  return id === undefined || from === to ? song : copyToSlot(song, trackId, id, to)
}

const deriveSlot = (song: Song, trackId: string, from: SlotName, to: SlotName, edit: (pattern: Pattern) => NoteEdit): Song =>
  deriveToSlot(song, trackId, (isSlot(from) && midiTrack(song, trackId)?.slots?.[from]) || "", to, edit)

/** Neues Pattern aus geänderten Noten. Hat die Funktion nichts zu ändern, bleibt auch der Song, wie er ist. */
export function deriveToSlot(song: Song, trackId: string, patternId: string, to: SlotName, edit: (pattern: Pattern) => NoteEdit): Song {
  if (!midiTrack(song, trackId) || !Object.hasOwn(song.patterns, patternId)) return song
  const pattern = song.patterns[patternId]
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

/**
 * Legt eine Folge wie „AABA“ ab `startTick` lückenlos als Blöcke auf die Spur, jeden so lang wie sein Pattern. Was dort
 * schon liegt, wird ersetzt. Ragt ein Block hinein, bleibt sein Teil außerhalb. Stand-Blöcke des Songablaufs bleiben.
 * Liegt genau diese Folge schon dort, kommt derselbe Song zurück. Unbekannter oder leerer Platz, zu viele Blöcke oder ein
 * zu langer Song: `EditError`.
 */
export function chainSlots(song: Song, trackId: string, chain: string, startTick: number): Song {
  const track = midiTrack(song, trackId)
  if (!track || chain === "" || !Number.isFinite(startTick)) return song
  if (chain.length > LIMITS.parts) throw new EditError("parts", LIMITS.parts)
  const from = Math.max(0, whole(startTick))
  let to = from
  const links = [...chain].map((slot): Omit<Part, "id"> => {
    if (!isSlot(slot)) throw new EditError("slot_unknown", slot)
    const pattern_id = track.slots?.[slot]
    if (pattern_id === undefined) throw new EditError("slot_empty", slot)
    const { length } = song.patterns[pattern_id]
    to += length
    return { pattern_id, tick_start: to - length, length, offset: 0, mute: false }
  })
  if (to > MAX_TICK) throw new EditError("ticks", MAX_TICK)

  const next = layBlocks(song, track, links, from, to)
  return next === song ? song : withinLimits(next)
}

/**
 * Legt Blöcke in den Bereich und nimmt weg, was dort liegt. Angeschnittene Blöcke behalten ihren Teil außerhalb. Liegen
 * genau diese Blöcke schon dort, kommt derselbe Song zurück.
 */
export function layBlocks(song: Song, track: MidiTrack, links: readonly Omit<Part, "id">[], from: number, to: number): Song {
  const inRange = (p: Part) => p.tick_start < to && endOf(p) > from && !isStatePart(song.patterns, p)
  const there = track.parts.filter(inRange).sort((a, b) => a.tick_start - b.tick_start)
  if (there.length === links.length && links.every((link, i) => sameBlock(link, there[i]))) return song
  const newId = freshPartIds(song)
  const kept = track.parts.flatMap((p) => {
    if (p.tick_start >= to || endOf(p) <= from || isStatePart(song.patterns, p)) return [p]
    const left = p.tick_start < from ? [{ ...p, length: from - p.tick_start }] : []
    if (endOf(p) <= to) return left
    const cut = to - p.tick_start
    const offset = wrap(p.offset + cut, song.patterns[p.pattern_id].length)
    return [...left, { ...p, id: left.length > 0 ? newId() : p.id, tick_start: to, length: p.length - cut, offset }]
  })
  // Hinten anfügen: Stand-Blöcke des Songablaufs müssen vorn bleiben.
  return swap(song, track, { ...track, parts: [...kept, ...links.map((link) => ({ id: newId(), ...link }))] })
}

const sameBlock = (a: Omit<Part, "id">, b: Part) =>
  a.pattern_id === b.pattern_id && a.tick_start === b.tick_start && a.length === b.length && a.offset === b.offset && a.mute === b.mute
