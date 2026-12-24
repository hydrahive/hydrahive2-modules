// Aufnahme in einen leeren Launchpad-Platz, als reine Funktionen. Der Song läuft dabei weiter, das Pattern beginnt aber
// bei 0: Runden (nach jedem Loop-Sprung eine neue) kommen hintereinander. Gerechnet wird wie bei der Aufnahme im Song.
import { barAt } from "../core/bars"
import { cutSpans } from "../core/spanLog"
import { takeOf, type TakeNote, type TakeRound, type TakeTime } from "../core/takes"
import type { PlayEvent } from "../studio/record/playEvents"
import type { MidiEvent, SlotName, Song } from "../types"
import { SLOTS, withinLimits } from "./limits"
import { freshPatternIds, isMidi } from "./parts"
import { alignRound, patternFrom, type RecordGrid } from "./recordRound"
import { assignSlot } from "./slots"

export interface PadTake {
  rounds: TakeRound[]
  /** Kurz vor dem Ende angeschlagen und darüber gehalten: Gemeint ist Schritt 1 des nächsten Durchlaufs. */
  early: TakeNote[]
}

/** So lang wird ein Ton auf Schritt 1 mindestens, auch wenn die Taste noch gedrückt ist: eine Sechzehntel */
const SHORT = 120

/** Gespieltes zwischen zwei Uhrzeiten. `now`: bis hierhin ist bekannt, was gespielt wurde. */
export function padTake(played: readonly PlayEvent[], { spans, start = 0, end, delayMs = 0 }: TakeTime, now = end): PadTake {
  // Ab dem Anfang geschnitten beginnt dort alles neu: Ein Ton kurz davor zählt dann zu Schritt 1.
  const cut = cutSpans(spans, start, end)
  if (cut.length === 0) return { rounds: [], early: [] }
  const until = Math.max(end + 0.001, now - delayMs / 1000)
  const again = { ...cut[0], at: end, until, jump: true }
  const own = played.filter((e) => e.type !== "on" || e.time - delayMs / 1000 < end)
  const { rounds } = takeOf(own, { spans: [...cut, again], start, end: until, delayMs })
  const next = rounds.pop()!
  return { rounds, early: next.notes.map((n) => ({ ...n, end: Math.max(n.end, n.start + SHORT) })) }
}

/**
 * Vorzeitig beendet: Es zählt der Taktstrich, der am nächsten liegt, aber kein gespielter Ton fällt weg. Mindestens ein Takt
 * bleibt.
 */
export function wholeBars(song: Song, { rounds, early }: PadTake): PadTake {
  const last = rounds[rounds.length - 1]
  if (!last) return { rounds, early }
  const { start, next } = barAt(song.signature_map, last.to)
  const near = last.to - start < next - last.to ? start : next
  const to = Math.max(near, ...last.notes.map((n) => barAt(song.signature_map, n.start).next))
  if (to > last.from) return { rounds: [...rounds.slice(0, -1), { ...last, to }], early }
  return { rounds: rounds.length > 1 ? rounds.slice(0, -1) : [{ ...last, to: next }], early }
}

/** Es wurde etwas gespielt, aber auf der Spur ist kein Platz mehr frei. */
export const noRoom = (song: Song, trackId: string, { rounds, early }: PadTake): boolean => {
  const track = song.tracks.filter(isMidi).find((t) => t.id === trackId)
  return track !== undefined && SLOTS.every((s) => track.slots?.[s] !== undefined) && (early.length > 0 || rounds.some((r) => r.notes.length > 0))
}

/**
 * Neues Pattern auf dem Platz, so lang wie alle Runden zusammen. Blöcke ändern sich nicht. Ist der Platz inzwischen belegt,
 * gilt der erste freie. Ohne Noten, ohne freien Platz (`noRoom`) und auf eingefrorenen Spuren kommt derselbe Song zurück.
 */
export function recordToSlot(song: Song, trackId: string, slot: SlotName, { rounds, early }: PadTake, quantize?: RecordGrid): Song {
  const track = song.tracks.filter(isMidi).find((t) => t.id === trackId)
  const free = [slot, ...SLOTS].find((s) => track?.slots?.[s] === undefined)
  if (!track || track.frozen || !free) return song
  const notes: TakeNote[] = []
  const events: MidiEvent[] = []
  let length = 0
  for (const round of rounds) {
    const by = length - round.from
    // Ohne Blöcke: Deren Swing gilt für den Platz nicht.
    const { notes: own } = alignRound(song, { ...track, parts: [] }, round, quantize, rounds.length === 1)
    notes.push(...own.map((n) => ({ ...n, start: n.start + by, end: n.end + by })))
    events.push(...round.events.map(([tick, ...rest]) => [tick + by, ...rest] as unknown as MidiEvent))
    length += round.to - round.from
  }
  for (const n of early) {
    if (!notes.some((o) => o.start === 0 && o.pitch === n.pitch)) notes.push({ ...n, start: 0, end: Math.min(length, n.end - n.start) })
  }
  if (notes.length === 0 || length < 1) return song
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch)
  const id = freshPatternIds(song)()
  const pattern = patternFrom(track, notes, events, { from: 0, to: length })
  return withinLimits(assignSlot({ ...song, patterns: { ...song.patterns, [id]: pattern } }, trackId, free, id))
}
