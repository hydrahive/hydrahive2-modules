// Aufnahme → Song, als reine Funktion für `useStudio.change`. Was gespielt wurde, kommt aus core/takes.ts.
//
// - Liegt an der Stelle ein Block, kommen die Noten hinein, sonst entsteht einer auf ganzen Takten. Teilt sich der Block
//   sein Pattern mit anderen, bekommt er ein eigenes. Wiederholt es sich im Block, wird es ausgeschrieben: Das Gespielte
//   klingt nur dort, wo es gespielt wurde. Gehaltene Töne enden spätestens mit ihrem Block.
// - `overdub` legt alle Runden übereinander. `replace` arbeitet wie ein Tonband: Jede bespielte Runde löscht die Noten,
//   über die sie läuft. Eine Runde, in der niemand spielt, löscht nichts.
// - `takes` macht aus jeder bespielten Loop-Runde ein eigenes Pattern auf einem freien Platz, die letzte ersetzt im Song,
//   was dort lag. Reichen die Plätze nicht, fallen die ältesten Fassungen weg.
// - Eine leere Aufnahme liefert denselben Song. Passt das Ergebnis nicht in die Grenzen: `EditError`.
import { barAt } from "../core/bars"
import { clipRound, type Take, type TakeRound } from "../core/takes"
import type { SlotName, Song } from "../types"
import { EditError } from "./errors"
import { MAX_TICK, SLOTS, withinLimits } from "./limits"
import { freshPatternIds, isMidi } from "./parts"
import { alignRound, patternFrom, trackOf, writeRound, type Range, type RecordGrid } from "./recordRound"
import { assignSlot, layBlocks } from "./slots"

export type RecordMode = "overdub" | "replace" | "takes"
export interface RecordOptions {
  mode: RecordMode
  /** Ein- und Ausstieg in Ticks: Es zählt nur, was darin beginnt. */
  range?: Range
  /** Beim Einspielen ans Raster rücken */
  quantize?: RecordGrid
}
export interface RecordResult {
  song: Song
  /** Warum nichts aufgenommen wurde */
  refused?: "frozen"
  /** Belegte Plätze, die älteste Fassung zuerst. Ist einer frei gewesen, steht die letzte im Song. */
  slots: SlotName[]
  /** So viele Fassungen fielen weg, weil kein Platz frei war */
  dropped: number
}

export function recordTake(song: Song, trackId: string, take: Take, { mode, range, quantize }: RecordOptions): RecordResult {
  const track = song.tracks.filter(isMidi).find((t) => t.id === trackId)
  const none: RecordResult = { song, slots: [], dropped: 0 }
  const all = take.rounds
  const rounds = !track ? [] : all.flatMap((round, i) => {
    const cut = range ? clipRound(round, range) : clipRound(round, round)
    if (!cut) return []
    const loops = all[i + 1]?.jump === true && all[i + 1].from === round.from && cut.from === round.from && cut.to === round.to
    const open = { start: !round.jump && cut.from === round.from, end: !all[i + 1]?.jump && cut.to === round.to }
    return [alignRound(song, track, cut, quantize, loops, open)]
  })
  if (!track || rounds.length === 0) return none
  if (track.frozen) return { ...none, refused: "frozen" }
  if (mode === "takes" && rounds.some((r) => r.notes.length > 0)) return recordTakes(song, trackId, rounds, loopOf(all), range)
  return { ...none, song: withinLimits(writeAll(song, trackId, rounds, mode === "replace")) }
}

function writeAll(song: Song, trackId: string, rounds: readonly TakeRound[], replace: boolean): Song {
  return rounds.reduce((now, round) => {
    const hull = rounds.filter((r) => r.from < round.to && r.to > round.from).flatMap((r) => r.notes)
    return writeRound(now, trackId, round, replace, hull)
  }, song)
}

/** Der Loop, der während der Aufnahme lief. Seine Länge zeigt die längste Runde. */
function loopOf(rounds: readonly TakeRound[]): Range | null {
  const from = rounds.findLast((r) => r.jump)?.from
  if (from === undefined) return null
  const own = rounds.filter((r, i) => (r.jump && r.from === from) || (rounds[i + 1]?.jump && rounds[i + 1].from === from))
  return { from, to: Math.max(...own.map((r) => r.to)) }
}

function recordTakes(song: Song, trackId: string, rounds: readonly TakeRound[], loop: Range | null, range?: Range): RecordResult {
  const last = rounds.findLast((r) => r.notes.length > 0)!
  // Ohne Loop-Sprung gibt es eine Fassung, so lang wie die Takte, in denen gespielt wurde.
  const whole = loop ?? { from: barAt(song.signature_map, last.notes[0].start).start, to: barAt(song.signature_map, Math.max(...last.notes.map((n) => n.end)) - 1).next }
  const area = { from: Math.max(whole.from, range?.from ?? 0), to: Math.min(whole.to, range?.to ?? Infinity) }
  if (area.to > MAX_TICK) throw new EditError("ticks", MAX_TICK)
  const inside = rounds.map((r) => clipRound(r, area)).filter((r) => r !== null && r.notes.length > 0) as TakeRound[]
  // Vor oder hinter dem Loop Gespieltes gehört zu keiner Fassung und kommt gewöhnlich in den Song.
  const outside = rounds.flatMap((r) => [clipRound(r, { from: r.from, to: area.from }), clipRound(r, { from: area.to, to: r.to })]).filter((r) => r !== null)
  let next = writeAll(song, trackId, outside, false)
  if (inside.length === 0) return { song: withinLimits(next), slots: [], dropped: 0 }

  const free = SLOTS.filter((slot) => trackOf(song, trackId).slots?.[slot] === undefined)
  const kept = inside.slice(-Math.max(1, free.length))
  const newId = freshPatternIds(next)
  const slots: SlotName[] = []
  let pattern_id = ""
  for (const [i, round] of kept.entries()) {
    pattern_id = newId()
    next = { ...next, patterns: { ...next.patterns, [pattern_id]: patternFrom(trackOf(next, trackId), round.notes, round.events, area) } }
    if (!free[i]) continue
    next = assignSlot(next, trackId, free[i], pattern_id)
    slots.push(free[i])
  }
  const block = { pattern_id, tick_start: area.from, length: area.to - area.from, offset: 0, mute: false }
  return { song: withinLimits(layBlocks(next, trackOf(next, trackId), [block], area.from, area.to)), slots, dropped: inside.length - kept.length }
}
