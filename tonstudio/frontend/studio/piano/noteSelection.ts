// Ausgewählte Noten der Pianorolle: die Note-Objekte selbst. Verschwindet eine (Rückgängig, Löschen, anderer Song),
// fällt sie auch hier heraus. Gehört nicht zum Song und nicht in den Verlauf.
import { create } from "zustand"
import type { NoteSet } from "../../edit/noteList"
import type { Note } from "../../types"
import { useStudio } from "../store"

const NONE: NoteSet = new Set()
export const useNoteSelection = create<{ patternId: string; chosen: NoteSet }>()(() => ({ patternId: "", chosen: NONE }))
export const chosenNotes = (): NoteSet => useNoteSelection.getState().chosen

/** Wählt genau diese Noten. Was nicht im Pattern steht, bleibt draußen. */
export function chooseNotes(patternId: string, notes: Iterable<Note>): void {
  const wanted = new Set(notes)
  const now = useNoteSelection.getState()
  const all = useStudio.getState().song?.patterns[patternId]?.notes ?? []
  const next = wanted.size > 0 ? new Set(all.filter((n) => wanted.has(n))) : NONE
  if (now.patternId === patternId && next.size === now.chosen.size && [...next].every((n) => now.chosen.has(n))) return
  useNoteSelection.setState({ patternId, chosen: next })
}
export const clearNotes = (): void => chooseNotes("", [])

useStudio.subscribe(({ song }, { song: before }) => {
  const { patternId, chosen } = useNoteSelection.getState()
  if (chosen.size === 0 || song === before) return
  if (song?.id !== before?.id) clearNotes()
  else if (song?.patterns[patternId] !== before?.patterns[patternId]) chooseNotes(patternId, chosen)
})
