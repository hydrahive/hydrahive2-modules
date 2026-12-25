// Noten auf dem Blatt setzen und ihre Länge ändern. Jede Änderung ist ein Schritt im Verlauf. Ohne React.
import { silentRows, unswung } from "../../core/place"
import { addNote, changeNote, replaceNotes, resizeNotes } from "../../edit/noteEdits"
import { withNotes, type NoteEdit } from "../../edit/noteList"
import { paintPart } from "../../edit/paint"
import { isStatePart } from "../../edit/seamState"
import { barIndex, type ScoreBar } from "../../score/bars"
import type { SongScore } from "../../score/songScore"
import type { MidiTrack, Note, Pattern } from "../../types"
import { editSong, refuseFrozen, useEditNotice } from "../blockActions"
import { change } from "../piano/noteActions"
import { LEAST } from "../piano/noteDrag"
import { pushNotes } from "../piano/noteKeyActions"
import { chooseNotes } from "../piano/noteSelection"
import { VELOCITY } from "../piano/roll"
import { select, selected } from "../selection"
import { useStudio } from "../store"
import { chooseTrack } from "../trackChoice"
import { chosenOn } from "./sheetEdits"

/** Warum etwas nicht ging, oder `done`. `drums`: erledigt, aber auf dem Blatt nicht zu sehen */
export type Written = "done" | "none" | "frozen" | "score_muted" | "score_range" | "score_taken" | "score_drums"

/** Zeigt den Grund auch an. */
function report(result: Written): Written {
  if (result.startsWith("score_")) useEditNotice.setState({ error: null, hint: result as "score_muted" | "score_range" | "score_drums" })
  return result
}

/** Setzt eine Note an eine Songstelle. `pitch` klingt, also mit dem Transponieren der Spur. Ohne Block entsteht einer über den Takt. */
export function placeNote(bars: readonly ScoreBar[], trackId: string, tick: number, pitch: number, length: number): Written {
  const { song, refused } = useStudio.getState(), track = song?.tracks.find((t) => t.id === trackId)
  if (!song || track?.kind !== "midi") return "none"
  if (track.frozen) {
    refuseFrozen(trackId)
    return "frozen"
  }
  const own = pitch - track.transpose
  if (own < 0 || own > 127 || pitch < 0 || pitch > 127) return report("score_range")
  const here = track.parts.filter((p) => !isStatePart(song.patterns, p) && p.tick_start <= tick && tick < p.tick_start + p.length)
  const part = here.find((p) => !p.mute && selected().has(p.id)) ?? here.find((p) => !p.mute)
  const failed = (): Written => (useStudio.getState().refused !== refused ? "frozen" : "none")
  if (part) {
    const { pattern_id } = part, pattern = song.patterns[pattern_id]
    if (silentRows(pattern)(own)) return report("score_muted")
    const at = unswung(pattern, (tick - part.tick_start + part.offset) % pattern.length, own)
    const there = pattern.notes.find((n) => n[0] === at && n[2] === own)
    if (!there && !change("note_add", pattern_id, (p) => addNote(p, [at, length, own, VELOCITY]))) return failed()
    select([part.id])
    chooseTrack(trackId)
    if (there) chooseNotes(pattern_id, [there])
    return "done"
  }
  // Ein stummer Block schluckt die Note, sie wäre nicht zu sehen.
  if (here.length > 0) return report("score_muted")
  const { start, end } = bars[barIndex(bars, tick)], made: { partId: string; patternId: string; notes: Iterable<Note> }[] = []
  editSong("note_add", (s) => {
    const painted = paintPart(s, trackId, { at: tick, from: start, to: end })
    if (painted === s) return s
    const { parts } = painted.tracks.find((t) => t.id === trackId) as MidiTrack, block = parts[parts.length - 1]
    const edit = addNote(painted.patterns[block.pattern_id], [tick - block.tick_start, Math.min(length, block.tick_start + block.length - tick), own, VELOCITY])
    made.push({ partId: block.id, patternId: block.pattern_id, notes: edit.chosen })
    return withNotes(painted, block.pattern_id, edit.notes)
  })
  const [block] = made
  if (!block || useStudio.getState().song === song) return failed()
  select([block.partId])
  chooseTrack(trackId)
  chooseNotes(block.patternId, block.notes)
  return "done"
}

function resize(score: SongScore, tool: (pattern: Pattern, notes: ReadonlySet<Note>) => NoteEdit): Written {
  const now = chosenOn(score), { refused } = useStudio.getState()
  if (!now) return "none"
  pushNotes(now.part.pattern_id, (p) => tool(p, now.notes), () => undefined, "note_resize")
  if (useStudio.getState().refused !== refused) return "frozen"
  return now.track.instrument.drums ? report("score_drums") : "done"
}
/** Gibt allen ausgewählten Noten diese Länge. */
export const setLength = (score: SongScore, ticks: number): Written => resize(score, (p, notes) => replaceNotes(p, notes, (n) => changeNote(n, n[0], ticks, n[2])))
/** Macht sie um so viel länger oder kürzer, gehalten ein Schritt im Verlauf. */
export const stretchOnSheet = (score: SongScore, ticks: number): Written => resize(score, (p, notes) => resizeNotes(p, notes, ticks, "end", LEAST))
