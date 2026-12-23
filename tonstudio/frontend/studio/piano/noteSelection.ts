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
/** Auswahl zu einem Stand der Noten. Führt Rückgängig oder Wiederholen dorthin zurück, gilt sie wieder. */
const choices = new WeakMap<readonly Note[], NoteSet>()
export const rememberChoice = (notes: readonly Note[], chosen: NoteSet): void => void choices.set(notes, chosen)
export const clearNotes = (): void => chooseNotes("", [])

useStudio.subscribe(({ song }, { song: before }) => {
  const { patternId, chosen } = useNoteSelection.getState()
  // Auch ohne Auswahl: Nach dem Löschen bringt Rückgängig sie zurück.
  if (patternId === "" || song === before) return
  if (song?.id !== before?.id) clearNotes()
  else if (song?.patterns[patternId]?.notes !== before?.patterns[patternId]?.notes) chooseNotes(patternId, choices.get(song?.patterns[patternId]?.notes ?? []) ?? chosen)
})
