// „Wer spielt wann?“ als reine Funktionen: ein Feld je MIDI-Spur und Teil des Songs.
import { endOf, muteParts, splitParts } from "../edit/parts"
import { isStatePart } from "../edit/seamState"
import type { MidiTrack, Section, Song } from "../types"

/** `none`: In diesem Teil hat die Spur keine Noten, dort gibt es nichts einzuschalten. */
export type Cell = "on" | "off" | "none"

export const rowsOf = (song: Song): MidiTrack[] => song.tracks.filter((t): t is MidiTrack => t.kind === "midi")
export const columnsOf = (song: Song): Section[] => song.sections.filter((s) => s.tick_end > s.tick_start).sort((a, b) => a.tick_start - b.tick_start)

const inside = (song: Song, track: MidiTrack, { tick_start, tick_end }: Section) => track.parts.filter((p) =>
  p.tick_start < tick_end && endOf(p) > tick_start && !isStatePart(song.patterns, p) && (song.patterns[p.pattern_id]?.notes.length ?? 0) > 0)

export function cellOf(song: Song, track: MidiTrack, section: Section): Cell {
  const parts = inside(song, track, section)
  return parts.length === 0 ? "none" : parts.some((p) => !p.mute) ? "on" : "off"
}

/** Schaltet die Spur in diesem Teil um. Blöcke, die über den Teil hinausreichen, werden an seinen Grenzen geteilt. */
export function toggleCell(song: Song, trackId: string, sectionId: string): Song {
  const section = song.sections.find((s) => s.id === sectionId)
  const rowIn = (s: Song) => rowsOf(s).find((t) => t.id === trackId)
  const row = rowIn(song)
  if (!section || !row) return song
  const cell = cellOf(song, row, section)
  if (cell === "none") return song
  const ids = (s: Song) => inside(s, rowIn(s)!, section).map((p) => p.id)
  const cut = [section.tick_start, section.tick_end].reduce((s, tick) => splitParts(s, ids(s), tick), song)
  return muteParts(cut, ids(cut), cell === "on")
}

/** Teil, der an dieser Stelle klingt */
export const columnAt = (columns: readonly Section[], tick: number): string | null => columns.findLast((s) => s.tick_start <= tick && tick < s.tick_end)?.id ?? null
