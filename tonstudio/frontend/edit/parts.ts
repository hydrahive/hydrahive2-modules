// Änderungen an Blöcken als reine Funktionen für `useStudio.change`, immer für mehrere Blöcke zugleich. Ändert sich
// nichts, kommt derselbe Song zurück. Unberührte Spuren, Blöcke und Patterns bleiben dieselben Objekte. Passt das
// Ergebnis nicht in die Grenzen des Song-Formats, wirft die Funktion einen `EditError`.
import { Budget, eachRepeat } from "../core/place"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Song } from "../types"
import { MAX_TICK, patternUsers, withinLimits } from "./limits"

export type PartIds = readonly string[]

/** Weg einer Gruppe. `tracks` zählt nur MIDI-Spuren, Audiospuren dazwischen werden übersprungen. */
export interface Shift {
  ticks: number
  tracks?: number
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value)) || 0      // nie −0
export const whole = (value: number) => (Number.isFinite(value) ? Math.round(value) : 0)
export const wrap = (tick: number, length: number) => ((tick % length) + length) % length
export const endOf = (part: Part) => part.tick_start + part.length
export const isMidi = (t: Song["tracks"][number]): t is MidiTrack => t.kind === "midi"

/** Neue IDs „b7“, „b8“ … hinter der höchsten vorhandenen */
export function freshIds(prefix: string, taken: string[]): () => string {
  const form = new RegExp(`^${prefix}(\\d{1,12})$`)
  let last = taken.reduce((max, id) => Math.max(max, Number(form.exec(id)?.[1] ?? 0)), 0)
  return () => `${prefix}${++last}`
}
export const partIds = (song: Song) => song.tracks.filter(isMidi).flatMap((t) => t.parts.map((p) => p.id))
export const freshPartIds = (song: Song) => freshIds("b", partIds(song))
export const freshPatternIds = (song: Song) => freshIds("p", Object.keys(song.patterns))

function withParts(song: Song, edit: (parts: Part[], lane: number) => Part[]): Song {
  let lane = 0
  let changed = false
  const tracks = song.tracks.map((t) => {
    if (!isMidi(t)) return t
    const parts = edit(t.parts, lane++)
    if (parts.length === t.parts.length && parts.every((p, i) => p === t.parts[i])) return t
    changed = true
    return { ...t, parts }
  })
  return changed ? { ...song, tracks } : song
}

/** Ersetzt jeden gewählten Block an seiner Stelle. */
function replaceParts(song: Song, ids: PartIds, edit: (part: Part) => Part[]): Song {
  const chosen = new Set(ids)
  return withParts(song, (parts) => parts.flatMap((p) => (chosen.has(p.id) ? edit(p) : [p])))
}

function chosenParts(song: Song, ids: PartIds): { part: Part; lane: number }[] {
  const chosen = new Set(ids)
  return song.tracks.filter(isMidi).flatMap((t, lane) => t.parts.filter((p) => chosen.has(p.id)).map((part) => ({ part, lane })))
}

/** Die Gruppe bleibt zusammen: Stößt ein Block an den Rand, halten alle an. */
function limitShift(song: Song, group: { part: Part; lane: number }[], { ticks, tracks = 0 }: Shift): Required<Shift> {
  const parts = group.map((g) => g.part)
  const lanes = group.map((g) => g.lane)
  const last = song.tracks.filter(isMidi).length - 1
  return {
    ticks: clamp(whole(ticks), -min(parts.map((p) => p.tick_start)), Math.max(0, MAX_TICK - max(parts.map(endOf)))),
    tracks: clamp(whole(tracks), -min(lanes), last - max(lanes)),
  }
}
const min = (values: number[]) => values.reduce((a, b) => Math.min(a, b), Infinity)
const max = (values: number[]) => values.reduce((a, b) => Math.max(a, b), -Infinity)

/** Verschiebt Blöcke in der Zeit und auf andere MIDI-Spuren. */
export function moveParts(song: Song, ids: PartIds, by: Shift): Song {
  const group = chosenParts(song, ids)
  if (group.length === 0) return song
  const { ticks, tracks } = limitShift(song, group, by)
  const moved = (p: Part) => (ticks === 0 ? p : { ...p, tick_start: p.tick_start + ticks })
  if (tracks === 0) return replaceParts(song, ids, (p) => [moved(p)])
  const chosen = new Set(ids)
  return withParts(song, (parts, lane) => [
    ...parts.filter((p) => !chosen.has(p.id)), ...group.filter((g) => g.lane + tracks === lane).map((g) => moved(g.part))])
}

/**
 * Zieht den Anfang. Der Inhalt bleibt an seiner Stelle; nach links kommen verdeckte Noten oder Wiederholungen hervor.
 * `least`: Kürzer wird kein Block. Der kürzeste hält die ganze Gruppe an.
 */
export function resizeStart(song: Song, ids: PartIds, ticks: number, least = 1): Song {
  const parts = chosenParts(song, ids).map((g) => g.part)
  if (parts.length === 0) return song
  const by = clamp(whole(ticks), -min(parts.map((p) => p.tick_start)), room(parts, least))
  return by === 0 ? song : replaceParts(song, ids, (p) => [{
    ...p, tick_start: p.tick_start + by, length: p.length - by, offset: wrap(p.offset + by, song.patterns[p.pattern_id].length),
  }])
}

/** Zieht das Ende. Über das Pattern hinaus wiederholt es sich. `least` wie bei `resizeStart`. */
export function resizeEnd(song: Song, ids: PartIds, ticks: number, least = 1): Song {
  const parts = chosenParts(song, ids).map((g) => g.part)
  if (parts.length === 0) return song
  const by = clamp(whole(ticks), -room(parts, least), Math.max(0, MAX_TICK - max(parts.map(endOf))))
  return by === 0 ? song : replaceParts(song, ids, (p) => [{ ...p, length: p.length + by }])
}

/** So viel darf jeder Block kürzer werden. */
const room = (parts: Part[], least: number) => Math.max(0, min(parts.map((p) => p.length)) - Math.max(1, whole(least)))

/** Teilt alle gewählten Blöcke, in denen `tick` liegt. Beide Hälften zeigen auf dasselbe Pattern. */
export function splitParts(song: Song, ids: PartIds, tick: number): Song {
  const at = whole(tick)
  const newId = freshPartIds(song)
  const next = replaceParts(song, ids, (p) => {
    const left = at - p.tick_start
    if (left <= 0 || left >= p.length) return [p]
    const offset = wrap(p.offset + left, song.patterns[p.pattern_id].length)
    return [{ ...p, length: left }, { ...p, id: newId(), tick_start: at, length: p.length - left, offset }]
  })
  return next === song ? song : withinLimits(next)
}

/**
 * Klebt die gewählten Blöcke je Spur zu einem zusammen, stumme und klingende getrennt. Was nur geteilt war, wird
 * wieder der alte Block. Alles andere wird mit Lücken und Wiederholungen in ein neues Pattern ausgeschrieben.
 */
export function glueParts(song: Song, ids: PartIds): Song {
  const chosen = new Set(ids)
  const newId = freshPatternIds(song)
  const added: Record<string, Pattern> = {}
  const next = withParts(song, (all) => [false, true].reduce((parts, mute) => {
    const group = parts.filter((p) => chosen.has(p.id) && p.mute === mute)
    if (group.length < 2) return parts
    const joined = joinNeighbours(song, group)
    let glued = joined[0]
    if (joined.length > 1) {
      const length = max(joined.map(endOf)) - glued.tick_start
      const pattern_id = newId()
      const first = song.patterns[glued.pattern_id]
      const frame = frameFor(first, wrap(glued.offset, first.length), length)
      added[pattern_id] = writeOut(song, joined, glued.tick_start - frame.lead, frame.length)
      glued = { ...glued, pattern_id, length, offset: frame.lead }
    }
    return parts.flatMap((p) => (p === group[0] ? [glued] : group.includes(p) ? [] : [p]))
  }, all))
  return next === song ? song : withinLimits({ ...next, patterns: { ...song.patterns, ...added } })
}

/** Blöcke nach Zeit. Setzt einer das Pattern des vorigen nahtlos fort, werden sie einer. */
function joinNeighbours(song: Song, group: Part[]): Part[] {
  const out: Part[] = []
  for (const part of [...group].sort((a, b) => a.tick_start - b.tick_start)) {
    const last = out.at(-1)
    const cycle = song.patterns[part.pattern_id].length
    if (last?.pattern_id === part.pattern_id && endOf(last) === part.tick_start
      && wrap(last.offset + last.length, cycle) === wrap(part.offset, cycle)) out[out.length - 1] = { ...last, length: last.length + part.length }
    else out.push(part)
  }
  return out
}

/** So viele Schritte hat ein Raster höchstens (backend/song_model_midi.py). */
const MAX_STEPS = 256

/** Raster für eine andere Länge: Die Schritte bleiben so lang, wie sie waren, also ändert sich ihre Zahl. */
function gridFor({ grid, length: before }: Pattern, length: number): Pattern["grid"] {
  const steps = clamp(Math.round((grid.steps * length) / before), 1, MAX_STEPS)
  return steps === grid.steps ? grid : { ...grid, steps }
}

/**
 * Rahmen für ein neues Pattern: `lead` Ticks vor dem Block, `length` insgesamt. Swing zählt ab Pattern-Anfang und trifft
 * jeden zweiten Schritt. Mit Swing reicht der Rahmen deshalb über ganze Schrittpaare, sonst klänge ein Ausschnitt, der
 * mitten in einem Paar beginnt, danach anders. Ohne Swing passt er genau auf den Block.
 */
function frameFor({ grid, length: cycle }: Pattern, offset: number, length: number): { lead: number; length: number } {
  if (!grid.swing && !Object.values(grid.rows ?? {}).some((row) => row.swing)) return { lead: 0, length }
  const pair = (2 * cycle) / grid.steps
  const first = Math.floor(offset / pair + 1e-6)
  const start = Math.round(first * pair)
  const pairs = Math.ceil((offset + length) / pair - 1e-6) - first
  return { lead: offset - start, length: Math.max(offset - start + length, Math.round(pairs * pair)) }
}

/**
 * Schreibt Blöcke in ein Pattern ab `from` aus. Noten enden wie beim Abspielen spätestens mit ihrem Block. Swing und
 * Zeilen kommen vom ersten Block.
 */
function writeOut(song: Song, parts: Part[], from: number, length: number): Pattern {
  const notes: Note[] = []
  const events: MidiEvent[] = []
  const budget = new Budget()
  for (const part of parts) {
    const pattern = song.patterns[part.pattern_id]
    eachRepeat(part, pattern, budget, (base, lo, hi) => {
      for (const note of pattern.notes) {
        if (note[0] < lo || note[0] >= hi) continue
        const start = base + note[0]
        const copy: Note = [...note]
        copy[0] = start - from
        copy[1] = Math.min(note[1], endOf(part) - start)
        notes.push(copy)
      }
      for (const event of pattern.events) {
        if (event[0] < lo || event[0] >= hi) continue
        const copy: MidiEvent = [...event]
        copy[0] = base + event[0] - from
        events.push(copy)
      }
    })
  }
  const byTick = (a: Note | MidiEvent, b: Note | MidiEvent) => a[0] - b[0]      // stabil: Bank bleibt vor Programm
  const first = song.patterns[parts[0].pattern_id]
  return { ...first, length, grid: gridFor(first, length), notes: notes.sort(byTick), events: events.sort(byTick) }
}

/**
 * Eigenes Pattern für einen Block. Zeigt er nur einen Ausschnitt, kommt nur der mit: Sonst brächte jedes kurze Stück
 * eines langen Imports alle Noten der Spur noch einmal in den Song.
 */
export function ownPattern(song: Song, part: Part): { pattern: Pattern; offset: number } {
  const pattern = song.patterns[part.pattern_id]
  const offset = wrap(part.offset, pattern.length)
  if (part.length === pattern.length || offset + part.length > pattern.length) return { pattern: { ...pattern }, offset }
  const { lead, length } = frameFor(pattern, offset, part.length)
  return { pattern: writeOut(song, [part], part.tick_start - lead, length), offset: lead }
}

/**
 * Pattern eines Blocks, in dem jede hörbare Stelle genau einmal vorkommt: Wiederholt es sich im Block, wird es
 * ausgeschrieben. `alone`: Niemand sonst benutzt es, dann bleibt es nach Möglichkeit dasselbe Objekt.
 */
export function flatPattern(song: Song, part: Part, alone: boolean): { pattern: Pattern; offset: number } {
  const pattern = song.patterns[part.pattern_id]
  const offset = wrap(part.offset, pattern.length)
  if (offset + part.length <= pattern.length) return alone ? { pattern, offset } : ownPattern(song, part)
  const { lead, length } = frameFor(pattern, offset, part.length)
  return { pattern: writeOut(song, [part], part.tick_start - lead, length), offset: lead }
}

/**
 * Kopiert Blöcke an eine andere Stelle. `ghost`: Die Kopie benutzt dasselbe Pattern, Änderungen wirken in beiden.
 * Sonst bekommt sie ein eigenes; zeigten zwei gewählte Blöcke dasselbe, teilen sich auch ihre Kopien eines.
 */
export function copyParts(song: Song, ids: PartIds, by: Shift, ghost = false): Song {
  const group = chosenParts(song, ids)
  if (group.length === 0) return song
  const { ticks, tracks } = limitShift(song, group, by)
  const newId = freshPartIds(song)
  const newPattern = freshPatternIds(song)
  const patterns = { ...song.patterns }
  const own = new Map<string, Pick<Part, "pattern_id" | "offset">>()
  const copies = group.map(({ part, lane }) => {
    const copy = { ...part, id: newId(), tick_start: part.tick_start + ticks }
    if (ghost) return { lane: lane + tracks, part: copy }
    const same = JSON.stringify([part.pattern_id, part.offset, part.length])
    let source = own.get(same)
    if (!source) {
      const { pattern, offset } = ownPattern(song, part)
      source = { pattern_id: newPattern(), offset }
      patterns[source.pattern_id] = pattern
      own.set(same, source)
    }
    return { lane: lane + tracks, part: { ...copy, ...source } }
  })
  const next = withParts(song, (parts, lane) => [...parts, ...copies.filter((c) => c.lane === lane).map((c) => c.part)])
  return withinLimits(ghost ? next : { ...next, patterns })
}

/**
 * Löst Geister-Kopien: Jeder gewählte Block bekommt ein eigenes Pattern, sofern ein anderer Block oder ein Platz seines
 * mitbenutzt. Das Pattern auf dem Platz bleibt dabei immer das Original.
 */
export function releaseParts(song: Song, ids: PartIds): Song {
  const users = patternUsers(song)
  const newPattern = freshPatternIds(song)
  const patterns = { ...song.patterns }
  const next = replaceParts(song, ids, (part) => {
    const left = users.get(part.pattern_id)! - 1
    if (left === 0) return [part]           // der letzte behält das Original
    users.set(part.pattern_id, left)
    const { pattern, offset } = ownPattern(song, part)
    const pattern_id = newPattern()
    patterns[pattern_id] = pattern
    return [{ ...part, pattern_id, offset }]
  })
  return next === song ? song : withinLimits({ ...next, patterns })
}

export const muteParts = (song: Song, ids: PartIds, mute: boolean): Song =>
  replaceParts(song, ids, (p) => [p.mute === mute ? p : { ...p, mute }])

/** Löscht Blöcke. Ihre Patterns bleiben, bis `dropUnusedPatterns` aufräumt. */
export const deleteParts = (song: Song, ids: PartIds): Song => replaceParts(song, ids, () => [])

/** IDs der Blöcke, die es vorher nicht gab, zum Auswählen nach Kopieren oder Teilen */
export function addedParts(before: Song, after: Song): string[] {
  const old = new Set(partIds(before))
  return partIds(after).filter((id) => !old.has(id))
}
