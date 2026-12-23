// Werte des Inspektors: feste Angaben für eine Spur oder mehrere Blöcke, als reine Funktionen für `useStudio.change`.
// Ändert sich nichts, kommt derselbe Song zurück. Stand-Blöcke des Songablaufs bleiben immer unberührt.
import { Budget, eachRepeat } from "../core/place"
import type { MidiTrack, Part, SlotName, Song } from "../types"
import { MAX_TICK, patternUsers } from "./limits"
import { clamp, isMidi, moveParts, type PartIds, resizeEnd, whole, wrap } from "./parts"
import { isStatePart } from "./seamState"
import { slotOf } from "./slots"

/** Grenzen aus backend/song_model_midi.py, jeweils in beide Richtungen */
export const TRANSPOSE_MAX = 127
export const VELOCITY_MAX = 127
export const DELAY_MAX = 1000
const MAX_NAME = 120

function setMidi(song: Song, id: string, field: "transpose" | "velocity_offset" | "delay_ms", value: number, max: number): Song {
  const track = song.tracks.find((t): t is MidiTrack => t.id === id && isMidi(t))
  if (!track || !Number.isFinite(value)) return song
  const next = clamp(value, -max, max)
  return track[field] === next ? song : { ...song, tracks: song.tracks.map((t) => (t === track ? { ...track, [field]: next } : t)) }
}

/** Halbtöne. Noten, die dabei aus dem MIDI-Bereich fallen, schweigen nur, sie gehen nicht verloren. */
export const setTranspose = (song: Song, id: string, semitones: number): Song => setMidi(song, id, "transpose", Math.round(semitones), TRANSPOSE_MAX)
export const setVelocityOffset = (song: Song, id: string, offset: number): Song => setMidi(song, id, "velocity_offset", Math.round(offset), VELOCITY_MAX)
/** Millisekunden, auf Zehntel gerundet. Positiv klingt später. */
export const setDelay = (song: Song, id: string, ms: number): Song => setMidi(song, id, "delay_ms", Math.round(ms * 10) / 10, DELAY_MAX)

/** Die gewählten Blöcke in der Reihenfolge der Spuren */
function pickedParts(song: Song, ids: ReadonlySet<string>): Part[] {
  if (ids.size === 0) return []
  return song.tracks.flatMap((t) => (isMidi(t) ? t.parts.filter((p) => ids.has(p.id) && !isStatePart(song.patterns, p)) : []))
}

function editParts(song: Song, ids: PartIds, edit: (part: Part) => Part): Song {
  const chosen = new Set(ids)
  let changed = false
  const tracks = song.tracks.map((t) => {
    if (!isMidi(t)) return t
    const parts = t.parts.map((p) => (chosen.has(p.id) && !isStatePart(song.patterns, p) ? edit(p) : p))
    if (parts.every((p, i) => p === t.parts[i])) return t
    changed = true
    return { ...t, parts }
  })
  return changed ? { ...song, tracks } : song
}

/** Getippt ist schnell eine Länge, deren Wiederholungen niemand mehr abspielen kann. Dann wirft es wie der Klangmotor. */
function playable(song: Song): Song {
  const budget = new Budget()
  for (const t of song.tracks) {
    if (!isMidi(t)) continue
    for (const p of t.parts) if (!p.mute && song.patterns[p.pattern_id]) eachRepeat(p, song.patterns[p.pattern_id], budget, () => undefined)
  }
  return song
}

/** Der früheste Block beginnt bei `tick`, die anderen behalten ihren Abstand zu ihm. */
export function setStart(song: Song, ids: PartIds, tick: number): Song {
  const parts = pickedParts(song, new Set(ids))
  if (parts.length === 0 || !Number.isFinite(tick)) return song
  return moveParts(song, parts.map((p) => p.id), { ticks: tick - parts.reduce((min, p) => Math.min(min, p.tick_start), Infinity) })
}

/** Alle bekommen dieselbe Länge. Über das Pattern hinaus wiederholt es sich. */
export function setLength(song: Song, ids: PartIds, ticks: number): Song {
  if (!Number.isFinite(ticks)) return song
  let longer = false
  const next = editParts(song, ids, (p) => {
    const length = clamp(whole(ticks), 1, Math.max(1, MAX_TICK - p.tick_start))
    if (length > p.length) longer = true
    return length === p.length ? p : { ...p, length }
  })
  return longer ? playable(next) : next
}

/** Ändert jede Länge um `by`. Kürzer als `least` wird dabei keiner. */
export function stepLength(song: Song, ids: PartIds, by: number, least: number): Song {
  const next = resizeEnd(song, pickedParts(song, new Set(ids)).map((p) => p.id), by, least)
  return by > 0 && next !== song ? playable(next) : next
}

/** Ab dieser Stelle ihres Patterns spielen die Blöcke. Über dessen Ende hinaus geht es vorn weiter. */
export const setOffset = (song: Song, ids: PartIds, ticks: number): Song =>
  Number.isFinite(ticks) ? editParts(song, ids, (p) => withOffset(song, p, whole(ticks))) : song
export const stepOffset = (song: Song, ids: PartIds, by: number): Song => editParts(song, ids, (p) => withOffset(song, p, p.offset + whole(by)))

function withOffset(song: Song, part: Part, ticks: number): Part {
  const offset = wrap(ticks, song.patterns[part.pattern_id].length)
  return offset === part.offset ? part : { ...part, offset }
}

/** Der Name steht am Pattern: Geister-Kopien heißen deshalb immer gleich. */
export function renameParts(song: Song, ids: PartIds, name: string): Song {
  const next = [...name].slice(0, MAX_NAME).join("")
  const used = new Set(pickedParts(song, new Set(ids)).map((p) => p.pattern_id))
  const renamed = [...used].filter((id) => song.patterns[id].name !== next).map((id) => [id, { ...song.patterns[id], name: next }] as const)
  return renamed.length === 0 ? song : { ...song, patterns: { ...song.patterns, ...Object.fromEntries(renamed) } }
}

export interface PartsInfo {
  count: number
  ids: string[]
  /** Anfang des frühesten Blocks */
  first: number
  /** Beginnen alle an derselben Stelle? */
  sameStart: boolean
  /** Gemeinsamer Wert, `null` bei verschiedenen */
  name: string | null
  length: number | null
  offset: number | null
  mute: boolean | null
  /** So viele der gewählten teilen ihre Noten mit einem anderen Block oder einem Platz, gewählt oder nicht. */
  ghosts: number
  /** Blöcke im Song, die Noten mit den gewählten teilen, die gewählten eingeschlossen */
  sharing: number
  /** Platz, auf dem Noten der gewählten liegen, bei mehreren der erste */
  slot: SlotName | undefined
}

/** Was der Inspektor über die gewählten Blöcke zeigt. `null`: Es ist keiner gewählt. */
export function partsInfo(song: Song, ids: ReadonlySet<string>): PartsInfo | null {
  const parts = pickedParts(song, ids)
  if (parts.length === 0) return null
  const same = <T>(value: (p: Part) => T): T | null => {
    const one = value(parts[0])
    return parts.every((p) => value(p) === one) ? one : null
  }
  const users = new Map<string, number>()
  for (const t of song.tracks) if (isMidi(t)) for (const p of t.parts) users.set(p.pattern_id, (users.get(p.pattern_id) ?? 0) + 1)
  const all = patternUsers(song)          // zählt auch die Plätze
  const own = [...new Set(parts.map((p) => p.pattern_id))]
  const shared = new Set(own.filter((id) => all.get(id)! > 1))
  return {
    count: parts.length,
    ids: parts.map((p) => p.id),
    first: parts.reduce((min, p) => Math.min(min, p.tick_start), Infinity),
    sameStart: same((p) => p.tick_start) !== null,
    name: same((p) => song.patterns[p.pattern_id].name),
    length: same((p) => p.length),
    offset: same((p) => p.offset),
    mute: same((p) => p.mute),
    ghosts: parts.filter((p) => shared.has(p.pattern_id)).length,
    sharing: [...shared].reduce((n, id) => n + users.get(id)!, 0),
    slot: song.tracks.flatMap((t) => own.map((id) => slotOf(t, id))).find((slot) => slot !== undefined),
  }
}
