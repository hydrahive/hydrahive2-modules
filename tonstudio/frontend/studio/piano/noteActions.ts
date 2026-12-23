// Änderungen an Noten, gleich für Maus und Tasten. Jede ist ein Schritt im Verlauf.
import { withNotes } from "../../edit/noteList"
import type { Note } from "../../types"
import { editSong } from "../blockActions"
import { useStudio } from "../store"
import { chooseNotes, chosenNotes, useNoteSelection } from "./noteSelection"

const notesOf = (patternId: string): Note[] => useStudio.getState().song?.patterns[patternId]?.notes ?? []

/** Die neue Note ist danach ausgewählt. */
export function addNote(patternId: string, note: Note): void {
  const before = notesOf(patternId)
  editSong("note_add", (s) => withNotes(s, patternId, [...before, note]))
  if (notesOf(patternId) !== before) chooseNotes(patternId, [note])
}

export function deleteNotes(): void {
  const { patternId } = useNoteSelection.getState()
  const chosen = chosenNotes()
  if (chosen.size > 0) editSong("note_delete", (s) => withNotes(s, patternId, notesOf(patternId).filter((n) => !chosen.has(n))))
}

export const chooseAllNotes = (patternId: string): void => chooseNotes(patternId, notesOf(patternId))
