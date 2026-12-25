// Noten auf dem Blatt auswählen, löschen und verschieben. Auswahl und Änderungen sind dieselben wie in der Pianorolle. Bewegt wird immer
// die gespeicherte Note um den Unterschied: Was das Glätten auf dem Blatt gerade rückt, bleibt so gespielt. Ohne React.
import { barAt } from "../../core/bars"
import { PPQ } from "../../core/time"
import { moveNotes, span, tickOf } from "../../edit/noteEdits"
import type { NoteEdit, NoteSet } from "../../edit/noteList"
import { moveInScale, type Scale } from "../../edit/scales"
import type { ScoreHead } from "../../score/heads"
import { SMOOTH_GRIDS, type SmoothGrid } from "../../score/smooth"
import { shownNotes, type SongScore } from "../../score/songScore"
import type { Tonality } from "../../score/spelling"
import type { MidiTrack, Note, Part, Pattern, Song } from "../../types"
import { pushNotes } from "../piano/noteKeyActions"
import { chooseNotes, useNoteSelection } from "../piano/noteSelection"
import { audition, usePlayer } from "../player"
import { select, selected } from "../selection"
import { useStudio } from "../store"
import { chooseTrack } from "../trackChoice"
import { collides, roomFor, sounds } from "./sheetRange"

export interface Chosen {
  song: Song
  track: MidiTrack
  part: Part
  /** Alle Blöcke auf dem Blatt mit diesem Pattern, `part` zuerst */
  parts: Part[]
  pattern: Pattern
  notes: NoteSet
}

/** Die ausgewählten Noten, die auf dem Blatt stehen. Was dort nicht zu sehen ist, ändert und löscht man von hier aus nicht, auch wenn es in der Pianorolle ausgewählt ist. */
export function chosenOn(score: Pick<SongScore, "trackIds" | "bars" | "grid">): Chosen | null {
  const { song } = useStudio.getState(), { patternId, chosen } = useNoteSelection.getState()
  const pattern = song?.patterns[patternId]
  if (!song || !pattern) return null
  const notes = shownNotes(song, score, patternId, chosen)
  if (notes.size === 0) return null
  const places = song.tracks.flatMap((track) => (track.kind === "midi" && score.trackIds.includes(track.id)
    ? track.parts.filter((p) => p.pattern_id === patternId && !p.mute).map((part) => ({ track, part })) : []))
  const place = places.find(({ part }) => selected().has(part.id)) ?? places[0]
  return place ? { song, pattern, notes, ...place, parts: [place.part, ...places.map((p) => p.part)] } : null
}

/** Wählt die Noten hinter einem Kopf, ihren Block und ihre Spur. `more`: dazu oder weg, solange es dasselbe Pattern ist. */
export function pickHead({ sources, trackId }: ScoreHead, more: boolean): void {
  if (sources.length === 0) return
  const [{ part }] = sources, id = part.pattern_id, own = sources.filter((s) => s.part.pattern_id === id).map((s) => s.note)
  const { patternId, chosen } = useNoteSelection.getState()
  let next = new Set(own)
  if (more && patternId === id) next = own.every((n) => chosen.has(n)) ? new Set([...chosen].filter((n) => !own.includes(n))) : new Set([...chosen, ...own])
  select([part.id])
  chooseTrack(trackId)
  chooseNotes(id, next)
}

/** Tonleiter des Blatts, gezählt wie die Noten im Pattern: Das Transponieren der Spur steckt nur im Blatt. */
export const patternScale = ({ fifths, minor }: Tonality, transpose: number): Scale =>
  ({ root: (((fifths * 7 + (minor ? 9 : 0) - transpose) % 12) + 12) % 12, kind: minor ? "minor" : "major" })

export interface Push {
  /** Rasterschritte */
  time?: -1 | 0 | 1
  /** Leiterstufen, beim Schlagzeug Halbtöne */
  steps?: -1 | 0 | 1
  semitones?: number
}

/** So viele besetzte Stellen überspringt eine Taste höchstens. */
const MOST_SKIPS = 24

/**
 * Verschiebt die Auswahl als ein Schritt im Verlauf, gehalten auch mehrmals. Steht am Ziel schon derselbe Ton, geht es darüber hinweg:
 * Zwei Noten unter einem Kopf könnte man nicht mehr trennen. `false`: Weiter geht es nicht.
 */
export function push({ pattern, track, part, parts, notes }: Chosen, { time = 0, steps = 0, semitones = 0 }: Push, tonality: Tonality, grid: SmoothGrid | null): boolean {
  const step = grid ? SMOOTH_GRIDS[grid] : PPQ / 4, [back, ahead] = roomFor(parts, pattern, notes)
  const { drums } = track.instrument, scale = steps !== 0 && !drums ? patternScale(tonality, track.transpose) : null
  const loud = usePlayer.getState().state !== "playing" && time === 0
  const tool = (p: Pattern): NoteEdit => {
    const stay: NoteEdit = { notes: p.notes, chosen: notes }
    for (let n = 1; n <= MOST_SKIPS; n++) {
      const ticks = n * time * step, pitch = n * (semitones + (drums ? steps : 0))
      // Ganz oder gar nicht: Am Rand angestoßen verlöre die Note ihren Abstand zum Raster.
      if (ticks < back || ticks > ahead) return stay
      const edit = scale ? moveInScale(p, notes, scale, n * steps) : moveNotes(p, notes, { ticks, pitch })
      const moved = new Map(p.notes.flatMap((old, i): [Note, Note][] => (notes.has(old) ? [[old, edit.notes[i]]] : [])))
      if ([...moved].some(([old, now]) => !sounds(now[2], track.transpose) || (!scale && now[2] - old[2] !== pitch))) return stay
      if (!collides(p, moved, step)) return edit
    }
    return stay
  }
  return pushNotes(part.pattern_id, tool, (pitch, velocity) => { if (loud) void audition(track.id, pitch, velocity) })
}

/** Takt der ersten ausgewählten Note, in dem Block und dem Durchlauf (ab 0), um den es geht */
export function barOf({ song, part, pattern, notes }: Chosen, round = 0): number {
  return barAt(song.signature_map, Math.max(0, part.tick_start - part.offset + round * pattern.length + span([...notes], tickOf)[0])).bar
}

/** Durchlauf eines Blocks, in dem ein Kopf steht. `tick`: seine Songstelle, durch das Glätten bis zu einem halben Viertel zu früh */
export function roundOf({ sources: [source] }: ScoreHead, patterns: Song["patterns"], tick: number): number {
  const length = source && patterns[source.part.pattern_id]?.length
  return length ? Math.max(0, Math.floor((tick + PPQ / 2 - (source.part.tick_start - source.part.offset) - source.note[0]) / length)) : 0
}

/** So oft steht ein Pattern im Song: jeder Block, jede Wiederholung darin */
export function timesUsed(song: Song, patternId: string): number {
  const pattern = song.patterns[patternId]
  if (!pattern || pattern.length < 1) return 0
  return song.tracks.reduce((sum, track) => sum + (track.kind === "midi" ? track.parts : []).reduce(
    (n, p) => (p.pattern_id === patternId && !p.mute ? n + Math.ceil((p.length + (p.offset % pattern.length)) / pattern.length) : n), 0), 0)
}
