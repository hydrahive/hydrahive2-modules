// Blöcke in die Zwischenablage und zurück, auch in einen anderen Song. Reine Funktionen, Regeln wie in parts.ts.
import type { MidiTrack, Part, Pattern, Song } from "../types"
import { MAX_TICK, withinLimits } from "./limits"
import { clamp, endOf, freshPartIds, freshPatternIds, isMidi, ownPattern, whole, type PartIds } from "./parts"
import { isStatePart } from "./seamState"
import { addTrack } from "./tracks"

/** Alles, was zum Einfügen nötig ist. Spätere Änderungen am Song wirken hier nicht mehr. */
export interface Clipping {
  songId: string
  /** Vom ersten Anfang bis zum letzten Ende */
  length: number
  /** Platz der obersten Spur unter den MIDI-Spuren */
  lane: number
  /** Spuren von der obersten bis zur untersten benutzten, auch leere dazwischen */
  tracks: { source: Pick<MidiTrack, "id" | "name" | "instrument" | "pads">; parts: Omit<Part, "id">[] }[]
  /** `pattern_id` der Blöcke zeigt hierher. Geister-Kopien untereinander teilen sich eines. */
  patterns: Record<string, Pattern>
}

export type HasBank = (soundfont: string) => boolean

/** `null`, wenn nichts Kopierbares gewählt ist. Stand-Blöcke des Songablaufs bleiben immer draußen. */
export function clipParts(song: Song, ids: PartIds): Clipping | null {
  const chosen = new Set(ids)
  const lanes = song.tracks.filter(isMidi)
    .map((track) => ({ track, parts: track.parts.filter((p) => chosen.has(p.id) && !isStatePart(song.patterns, p)) }))
  const first = lanes.findIndex((l) => l.parts.length > 0)
  if (first < 0) return null
  const used = lanes.slice(first, lanes.findLastIndex((l) => l.parts.length > 0) + 1)
  const all = used.flatMap((l) => l.parts)
  const start = all.reduce((n, p) => Math.min(n, p.tick_start), Infinity)
  const patterns: Record<string, Pattern> = {}
  const own = new Map<string, Pick<Part, "pattern_id" | "offset">>()
  const copy = ({ id: _, ...part }: Part): Omit<Part, "id"> => {
    const same = JSON.stringify([part.pattern_id, part.offset, part.length])
    let source = own.get(same)
    if (!source) {
      const { pattern, offset } = ownPattern(song, { id: _, ...part })
      source = { pattern_id: `${own.size}`, offset }
      patterns[source.pattern_id] = pattern
      own.set(same, source)
    }
    return { ...part, ...source, tick_start: part.tick_start - start }
  }
  return {
    songId: song.id, lane: first, patterns,
    length: all.reduce((n, p) => Math.max(n, endOf(p)), 0) - start,
    tracks: used.map(({ track: { id, name, instrument, pads }, parts }) => ({ source: { id, name, instrument, ...(pads && { pads }) }, parts: parts.map(copy) })),
  }
}

/**
 * Fügt an der Stelle `tick` ein, immer mit eigenen Patterns. Im selben Song landet alles auf den alten Spuren. Sonst zählt
 * der Platz unter den MIDI-Spuren: Reicht er nicht, rückt die Gruppe nach oben, und was dann noch fehlt, wird angelegt.
 * `hasBank`: Gibt es die Klangbank hier? Sonst bekommt die neue Spur die mitgelieferte, der Server lehnte den Song ab.
 * `sameProject`: Eigene Samples kommen nur im selben Projekt mit. Woanders gibt es die Datei nicht, oder eine andere heißt so.
 */
export function pasteParts(song: Song, clip: Clipping, tick: number, hasBank: HasBank = () => true, sameProject = true): Song {
  const start = clamp(whole(tick), 0, Math.max(0, MAX_TICK - clip.length))
  const { song: base, targets } = targetsFor(song, clip, hasBank, sameProject)
  const newId = freshPartIds(base)
  const newPattern = freshPatternIds(base)
  const ids = new Map(Object.keys(clip.patterns).map((key) => [key, newPattern()]))
  const added = new Map(clip.tracks.map(({ parts }, i) => [targets[i], parts.map((p): Part => (
    { ...p, id: newId(), pattern_id: ids.get(p.pattern_id)!, tick_start: p.tick_start + start }))]))
  // Hinten anfügen: Stand-Blöcke des Songablaufs müssen vorn bleiben.
  const tracks = base.tracks.map((t) => {
    const parts = added.get(t.id)
    return parts?.length && isMidi(t) ? { ...t, parts: [...t.parts, ...parts] } : t
  })
  const patterns = Object.fromEntries([...ids].map(([key, id]) => [id, { ...clip.patterns[key] }]))
  return withinLimits({ ...base, tracks, patterns: { ...base.patterns, ...patterns } })
}

/** IDs der Zielspuren, dazu der Song mit den Spuren, die dafür fehlten */
function targetsFor(song: Song, clip: Clipping, hasBank: HasBank, sameProject: boolean): { song: Song; targets: string[] } {
  const lanes = song.tracks.filter(isMidi).map((t) => t.id)
  const old = clip.tracks.map((t) => t.source.id)
  if (clip.songId === song.id && old.every((id) => lanes.includes(id))) return { song, targets: old }
  const first = clamp(clip.lane, 0, Math.max(0, lanes.length - old.length))
  const targets = lanes.slice(first, first + old.length)
  let next = song
  for (const { source } of clip.tracks.slice(targets.length)) {
    const { name, pads } = source
    const instrument = hasBank(source.instrument.soundfont) ? source.instrument : { ...source.instrument, soundfont: "builtin", bank: 0 }
    next = addTrack(next, { kind: instrument.drums ? "drums" : "midi", name })
    const track = next.tracks[next.tracks.length - 1]
    targets.push(track.id)
    next = { ...next, tracks: next.tracks.map((t) => (t === track ? { ...track, instrument, ...(sameProject && pads && { pads }) } as MidiTrack : t)) }
  }
  return { song: next, targets }
}
