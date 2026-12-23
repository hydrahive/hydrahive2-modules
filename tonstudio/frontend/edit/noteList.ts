// Gemeinsame Form aller Noten-Werkzeuge. Noten haben keine ID: Gemeint ist immer das Objekt selbst. Weil der Song
// unveränderlich ist und unberührte Noten dieselben Objekte bleiben, übersteht die Auswahl jede fremde Änderung.
import type { Note, Pattern, Song } from "../types"
import { withinLimits } from "./limits"

export type NoteSet = ReadonlySet<Note>

export interface NoteEdit {
  notes: readonly Note[]
  /** Danach ausgewählt, jede davon steht in `notes` */
  chosen: NoteSet
}

/**
 * Ein Werkzeug: ändert die gewählten Noten eines Patterns. Unberührte Noten bleiben dieselben Objekte. Ändert sich
 * nichts, kommt dieselbe Liste zurück. Zusätze (fünftes Feld) bleiben an ihrer Note.
 */
export type NoteTool = (pattern: Pattern, chosen: NoteSet) => NoteEdit

/** Setzt die Noten eines Patterns. Alle Geister-Kopien ändern sich mit. Zu viele Noten: `EditError`. */
export function withNotes(song: Song, patternId: string, notes: readonly Note[]): Song {
  const pattern = song.patterns[patternId]
  if (!pattern || pattern.notes === notes) return song
  return withinLimits({ ...song, patterns: { ...song.patterns, [patternId]: { ...pattern, notes: [...notes] } } })
}
