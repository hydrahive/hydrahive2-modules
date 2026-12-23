// Änderungen an Noten, gleich für Maus und Tasten. Jede ist ein Schritt im Verlauf.
import { eraseNotes, glueNotes, splitNotes } from "../../edit/noteEdits"
import { withNotes, type NoteEdit, type NoteSet } from "../../edit/noteList"
import type { Note, Pattern } from "../../types"
import { editSong } from "../blockActions"
import { useStudio } from "../store"
import { applyDrag, type NoteDrag } from "./noteDrag"
import { chooseNotes, chosenNotes, useNoteSelection } from "./noteSelection"

const notesOf = (patternId: string): Note[] => useStudio.getState().song?.patterns[patternId]?.notes ?? []

/** Ein Werkzeug als ein Schritt. Danach ist ausgewählt, was es liefert. */
function change(label: string, patternId: string, tool: (pattern: Pattern) => NoteEdit): void {
  const { song } = useStudio.getState()
  const pattern = song?.patterns[patternId]
  if (!pattern) return
  let chosen: NoteSet = new Set()
  editSong(label, (s) => {
    const edit = tool(pattern)
    chosen = edit.chosen
    return withNotes(s, patternId, edit.notes)
  })
  if (useStudio.getState().song !== song) chooseNotes(patternId, chosen)
}

/** Schreibt einen Zug mit der Maus in den Song. */
export function dropDrag(patternId: string, chosen: NoteSet, drag: NoteDrag): void {
  const tool = (p: Pattern) => applyDrag(p, chosen, drag)
  if (drag.kind === "move") change("note_move", patternId, tool)
  else if (drag.kind === "copy") change("note_copy", patternId, tool)
  else if (drag.kind === "brush") change("note_brush", patternId, tool)
  else change("note_resize", patternId, tool)
}
export const splitAt = (patternId: string, notes: NoteSet, tick: number): void => change("note_split", patternId, (p) => splitNotes(p, notes, tick))
export const glue = (patternId: string, notes: NoteSet): void => change("note_glue", patternId, (p) => glueNotes(p, notes))

/** Löscht genau diese Noten. Die übrige Auswahl bleibt. */
export function erase(patternId: string, notes: NoteSet): void {
  editSong("note_delete", (s) => (s.patterns[patternId] ? withNotes(s, patternId, eraseNotes(s.patterns[patternId], notes).notes) : s))
}

/** Die neue Note ist danach ausgewählt. */
export function addNote(patternId: string, note: Note): void {
  const before = notesOf(patternId)
  editSong("note_add", (s) => withNotes(s, patternId, [...before, note]))
  if (notesOf(patternId) !== before) chooseNotes(patternId, [note])
}

export function deleteNotes(): void {
  const { patternId } = useNoteSelection.getState()
  const chosen = chosenNotes()
  if (chosen.size > 0) erase(patternId, chosen)
}

export const chooseAllNotes = (patternId: string): void => chooseNotes(patternId, notesOf(patternId))
