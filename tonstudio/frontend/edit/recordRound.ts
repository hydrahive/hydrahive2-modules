// Eine aufgenommene Runde in die Blöcke einer Spur schreiben. Reine Funktionen, die Regeln stehen in record.ts.
import { barAt } from "../core/bars"
import { swung, unswung } from "../core/place"
import { clipRound, laneKey, laneOf, type TakeNote, type TakeRound } from "../core/takes"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Song } from "../types"
import { EditError } from "./errors"
import { eventValue, laneEvents } from "./lanes"
import { MAX_TICK, patternUsers } from "./limits"
import { clamp, endOf, flatPattern, freshPartIds, freshPatternIds, isMidi, wrap } from "./parts"
import { quantizeNotes, type QuantizeOptions } from "./quantize"
import { isStatePart } from "./seamState"

export type RecordGrid = Pick<QuantizeOptions, "step" | "triplet" | "dotted" | "swing" | "strength" | "ends">
export interface Range {
  from: number
  to: number
}

const SIXTEENTH = 120
const MAX_STEPS = 256
export const trackOf = (song: Song, id: string): MidiTrack => song.tracks.filter(isMidi).find((t) => t.id === id)!
/** Stumme Blöcke und Stand-Blöcke nehmen nichts auf: Darin wäre das Gespielte nicht zu hören. */
const openParts = (song: Song, track: MidiTrack) => track.parts.filter((p) => !p.mute && !isStatePart(song.patterns, p))
const blockAt = (parts: readonly Part[], tick: number) => parts.findLast((p) => p.tick_start <= tick && tick < endOf(p))

/** Leeres Pattern in Sechzehnteln, sehr lange gröber */
export function emptyPattern(track: MidiTrack, length: number): Pattern {
  let steps = Math.max(1, Math.round(length / SIXTEENTH))
  while (steps > MAX_STEPS) steps = Math.ceil(steps / 2)
  return { name: track.name, kind: track.instrument.drums ? "drums" : "notes", length, grid: { steps, swing: 0 }, notes: [], events: [] }
}

/**
 * Gehörte Stellen → geschriebene: Swing des Blocks heraus, danach auf Wunsch ans Raster. Das Raster beginnt an jedem
 * Taktwechsel neu. `loops`: Hinter dem Ende kommt wieder der Anfang, eine zu frühe Eins landet dort. `open`: An diesem Rand
 * wurde nur ein- oder ausgeschaltet, ein Ton darf auf den Rasterpunkt daneben rücken.
 */
export function alignRound(
  song: Song, track: MidiTrack, round: TakeRound, grid: RecordGrid | undefined, loops: boolean, open = { start: false, end: false },
): TakeRound {
  const parts = openParts(song, track)
  const written = round.notes.map((note): TakeNote => {
    const part = blockAt(parts, note.start)
    if (!part) return note
    const pattern = song.patterns[part.pattern_id]
    const tick = wrap(note.start - part.tick_start + part.offset, pattern.length)
    const by = Math.max(round.from - note.start, unswung(pattern, tick, note.pitch) - tick)
    return by ? { ...note, start: note.start + by, end: note.end + by } : note
  })
  if (!grid) return { ...round, notes: written }
  const map = song.signature_map
  const from = open.start ? barAt(map, round.from).start : round.from
  const to = open.end ? barAt(map, round.to - 1).next + 1 : round.to
  const starts = [from, ...song.signature_map.map((s) => s.tick).filter((t) => t > from && t < to), to]
  const notes = starts.slice(0, -1).flatMap((start, i) => {
    const last = i === starts.length - 2
    // Der Taktstrich des nächsten Stücks gehört als Ziel noch dazu.
    const length = starts[i + 1] - start + (last ? 0 : 1)
    const own = written.filter((n) => n.start >= start && n.start < starts[i + 1]).map((n): Note => [n.start - start, n.end - n.start, n.pitch, n.velocity])
    const pattern = { ...emptyPattern(track, length), notes: own }
    const origin = start - barAt(song.signature_map, start).start
    const options = { ...grid, origin, repeats: loops && starts.length === 2 }
    const target = last ? [] : quantizeNotes(pattern, new Set(own), { ...options, strength: 1 }).notes
    return quantizeNotes(pattern, new Set(own), options).notes.map(([tick, duration, pitch, velocity], k): TakeNote => {
      // Die Eins nach einem Taktwechsel kann neben dem Raster davor liegen. Ist sie näher, gilt sie.
      const way = last ? 0 : starts[i + 1] - start - own[k][0]
      const at = last || way >= Math.abs(target[k][0] - own[k][0]) ? tick : own[k][0] + Math.round(way * clamp(grid.strength ?? 1, 0, 1))
      return { start: start + at, end: start + at + duration, pitch, velocity }
    })
  })
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  return {
    ...round, notes, from: Math.min(round.from, ...notes.map((n) => n.start)),
    to: open.end ? Math.max(round.to, ...notes.map((n) => n.end)) : round.to,
  }
}

/** Schreibt eine Runde in die Spur. `replace`: Noten des Bereichs weichen. `hull`: Noten aller Runden an dieser Stelle */
export function writeRound(song: Song, trackId: string, round: TakeRound, replace: boolean, hull: readonly TakeNote[]): Song {
  const parts = openParts(song, trackOf(song, trackId)).filter((p) => p.tick_start < round.to && endOf(p) > round.from)
  const cuts = [...new Set([round.from, round.to, ...parts.flatMap((p) => [p.tick_start, endOf(p)])])]
    .filter((t) => t >= round.from && t <= round.to).sort((a, b) => a - b)
  const pieces: (Range & { part?: Part })[] = []
  for (let i = 1; i < cuts.length; i++) {
    const part = blockAt(parts, cuts[i - 1])
    const last = pieces[pieces.length - 1]
    if (last && last.part === part) last.to = cuts[i]
    else pieces.push({ from: cuts[i - 1], to: cuts[i], part })
  }
  return pieces.reduce((now, piece) => (piece.part ? intoBlock(now, trackId, piece.part, round, piece, replace) : newBlock(now, trackId, round, piece, hull)), song)
}

function intoBlock(song: Song, trackId: string, part: Part, round: TakeRound, range: Range, replace: boolean): Song {
  const mine = clipRound(round, range)
  if (!mine && !replace) return song
  const alone = patternUsers(song).get(part.pattern_id) === 1
  const { pattern, offset } = flatPattern(song, part, alone)
  const base = part.tick_start - offset
  const added = (mine?.notes ?? []).map((n): Note => [clamp(n.start - base, 0, pattern.length - 1), n.end - n.start, n.pitch, n.velocity])
  // Derselbe Ton auf derselben Stelle: Es gilt der neue, sonst stapeln sich Noten von Runde zu Runde.
  const taken = new Set(added.map((n) => `${n[0]} ${n[2]}`))
  const kept = pattern.notes.filter((n) => {
    if (taken.has(`${n[0]} ${n[2]}`)) return false
    const heard = base + swung(pattern, n[0], n[2]) + (n[4]?.s ?? 0)
    return !replace || heard < range.from || heard >= range.to
  })
  const events = mergeEvents(pattern, (mine?.events ?? []).map((e) => shifted(e, -base)), replace ? { from: range.from - base, to: range.to - base } : undefined)
  if (added.length === 0 && kept.length === pattern.notes.length && events === pattern.events) return song
  const pattern_id = alone ? part.pattern_id : freshPatternIds(song)()
  const patterns = { ...song.patterns, [pattern_id]: { ...pattern, notes: [...kept, ...added], events } }
  const next = part.pattern_id === pattern_id && part.offset === offset ? part : { ...part, pattern_id, offset }
  return withTrack({ ...song, patterns }, trackId, (t) => (next === part ? t : { ...t, parts: t.parts.map((p) => (p === part ? next : p)) }))
}

/** Neuer Block auf ganzen Takten, höchstens bis zu den Nachbarn */
function newBlock(song: Song, trackId: string, round: TakeRound, range: Range, hull: readonly TakeNote[]): Song {
  const mine = clipRound(round, range)
  if (!mine) return song
  const near = hull.filter((n) => n.start >= range.from && n.start < range.to)
  const first = Math.min(...near.map((n) => n.start), ...mine.notes.map((n) => n.start), ...mine.events.slice(0, 1).map((e) => e[0]))
  const ends = [...near, ...mine.notes].map((n) => Math.min(n.end, range.to))
  const last = ends.length > 0 ? Math.max(...ends) : mine.events[mine.events.length - 1][0] + 1
  const track = trackOf(song, trackId)
  const parts = openParts(song, track)
  const from = Math.max(barAt(song.signature_map, first).start, ...parts.filter((p) => endOf(p) <= first).map(endOf))
  const to = Math.min(barAt(song.signature_map, last - 1).next, ...parts.filter((p) => p.tick_start >= last).map((p) => p.tick_start))
  if (to > MAX_TICK) throw new EditError("ticks", MAX_TICK)
  const { notes, events } = clipRound(mine, { from, to }) ?? mine
  const pattern_id = freshPatternIds(song)()
  const part: Part = { id: freshPartIds(song)(), pattern_id, tick_start: from, length: to - from, offset: 0, mute: false }
  return withTrack({ ...song, patterns: { ...song.patterns, [pattern_id]: patternFrom(track, notes, events, { from, to }) } }, trackId, (t) => ({ ...t, parts: [...t.parts, part] }))
}

export const patternFrom = (track: MidiTrack, notes: readonly TakeNote[], events: readonly MidiEvent[], { from, to }: Range): Pattern => ({
  ...emptyPattern(track, to - from), notes: notes.map((n): Note => [n.start - from, n.end - n.start, n.pitch, n.velocity]), events: events.map((e) => shifted(e, -from)),
})

const shifted = ([tick, ...rest]: MidiEvent, by: number) => [tick + by, ...rest] as unknown as MidiEvent
const withTrack = (song: Song, id: string, edit: (track: MidiTrack) => MidiTrack): Song => {
  const track = trackOf(song, id)
  const next = edit(track)
  return next === track ? song : { ...song, tracks: song.tracks.map((t) => (t === track ? next : t)) }
}

/**
 * Aufgenommene Regler ersetzen die vorhandenen desselben Reglers, solange er bewegt wurde (`area`: im ganzen Bereich).
 * Galt danach schon ein Wert, gilt er wieder. Regler, die niemand angefasst hat, bleiben immer.
 */
function mergeEvents(pattern: Pattern, added: readonly MidiEvent[], area?: Range): MidiEvent[] {
  if (added.length === 0) return pattern.events
  const lanes = new Map<string, MidiEvent[]>()
  for (const e of added) lanes.set(laneKey(e), [...(lanes.get(laneKey(e)) ?? []), e])
  const gone = new Set<MidiEvent>()
  const back: MidiEvent[] = []
  for (const group of lanes.values()) {
    const last = group[group.length - 1]
    const [from, to] = area ? [area.from, area.to] : [group[0][0], last[0] + 1]
    const old = laneEvents(pattern, laneOf(last))
    for (const e of old) if (e[0] >= from && e[0] < to) gone.add(e)
    const before = old.findLast((e) => e[0] < to)
    if (before && to < pattern.length && eventValue(before) !== eventValue(last) && !old.some((e) => e[0] === to)) back.push(shifted(before, to - before[0]))
  }
  return [...pattern.events.filter((e) => !gone.has(e)), ...added, ...back].sort((a, b) => a[0] - b[0])
}
