// Änderungen an Noten, gleich für Maus und Tasten. Jede ist ein Schritt im Verlauf.
import { eraseNotes, glueNotes, splitNotes } from "../../edit/noteEdits"
import { withNotes, type NoteEdit, type NoteSet } from "../../edit/noteList"
import type { Note, Pattern } from "../../types"
import { editSong } from "../blockActions"
import { useStudio } from "../store"
import { applyDrag, type NoteDrag } from "./noteDrag"
import { chooseNotes, chosenNotes, rememberChoice, useNoteSelection } from "./noteSelection"

const notesOf = (patternId: string): Note[] => useStudio.getState().song?.patterns[patternId]?.notes ?? []

/**
 * Ein Werkzeug als ein Schritt. Danach ist ausgewählt, was es liefert, nach Rückgängig wieder, was es vorher war.
 * `merge` wie bei `useStudio.change`. `false`: Es hat sich nichts geändert.
 */
export function change(label: string, patternId: string, tool: (pattern: Pattern) => NoteEdit, merge?: string): boolean {
  const { song } = useStudio.getState()
  const pattern = song?.patterns[patternId]
  if (!pattern) return false
  const own = useNoteSelection.getState()
  const before: NoteSet = own.patternId === patternId ? own.chosen : new Set()
  let chosen: NoteSet = new Set()
  editSong(label, (s) => {
    const edit = tool(pattern)
    chosen = edit.chosen
    return withNotes(s, patternId, edit.notes)
  }, merge)
  if (useStudio.getState().song === song) return false
  rememberChoice(pattern.notes, before)
  rememberChoice(notesOf(patternId), chosen)
  chooseNotes(patternId, chosen)
  return true
}

/** Schreibt einen Zug mit der Maus in den Song. */
export function dropDrag(patternId: string, chosen: NoteSet, drag: NoteDrag): void {
  const tool = (p: Pattern) => applyDrag(p, chosen, drag)
  if (drag.kind === "move") change("note_move", patternId, tool)
  else if (drag.kind === "copy") change("note_copy", patternId, tool)
  else if (drag.kind === "brush") change("note_brush", patternId, tool)
  else if (drag.kind === "chord") change("note_chord", patternId, tool)
  else change("note_resize", patternId, tool)
}
export const splitAt = (patternId: string, notes: NoteSet, tick: number): boolean => change("note_split", patternId, (p) => splitNotes(p, notes, tick))
export const glue = (patternId: string, notes: NoteSet): boolean => change("note_glue", patternId, (p) => glueNotes(p, notes))

/** Löscht genau diese Noten. Die übrige Auswahl bleibt. */
export function erase(patternId: string, notes: NoteSet, label: "note_delete" | "note_cut" = "note_delete"): void {
  const chosen = chosenNotes()
  const rest = new Set([...chosen].filter((n) => !notes.has(n)))
  change(label, patternId, (p) => ({ notes: eraseNotes(p, notes).notes, chosen: rest }))
}

/** Die neue Note ist danach ausgewählt. */
export function addNote(patternId: string, note: Note): void {
  change("note_add", patternId, (p) => ({ notes: [...p.notes, note], chosen: new Set([note]) }))
}

export function deleteNotes(label?: "note_cut"): void {
  const { patternId } = useNoteSelection.getState()
  const chosen = chosenNotes()
  if (chosen.size > 0) erase(patternId, chosen, label)
}

export const chooseAllNotes = (patternId: string): void => chooseNotes(patternId, notesOf(patternId))
