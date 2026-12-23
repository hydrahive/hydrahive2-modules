// Befehle für Spuren, gleich für Menü, Tasten und Maus. Gerechnet wird in edit/tracks.ts.
import { addedTracks, addTrack, deleteTrack, duplicateTrack, moveTrack, renameTrack, setTrackColor } from "../edit/tracks"
import { editSong } from "./blockActions"
import { grab } from "./history"
import { placeFor } from "./reorder"
import { useStudio } from "./store"
import { chooseTrack } from "./trackChoice"

export const TRACK_ACTIONS = ["up", "down", "double", "ghost", "delete"] as const
export type TrackAction = (typeof TRACK_ACTIONS)[number]

const indexOf = (id: string) => useStudio.getState().song?.tracks.findIndex((t) => t.id === id) ?? -1

/** Liefert die ID der neuen Spur, wenn eine entstanden ist. Sie ist dann gewählt. */
function added(edit: () => void): string | undefined {
  const before = useStudio.getState().song
  edit()
  const { song } = useStudio.getState()
  const id = before && song ? addedTracks(before, song)[0] : undefined
  if (id) chooseTrack(id)
  return id
}

export const newTrack = (kind: "midi" | "drums", name: string): string | undefined =>
  added(() => editSong("track_add", (s) => addTrack(s, { kind, name })))

export const nameTrack = (id: string, name: string): void => editSong("track_rename", (s) => renameTrack(s, id, name))
export const colorTrack = (id: string, color: string | null): void => editSong("track_color", (s) => setTrackColor(s, id, color))

/** Verschiebt in eine Lücke der Liste, 0 ist vor der ersten Spur. */
export function dropTrack(id: string, gap: number): void {
  const from = indexOf(id)
  if (from >= 0) editSong("track_move", (s) => moveTrack(s, id, placeFor(from, gap)))
}

/** `held`: Die Taste wird gehalten, dann bleibt es ein Schritt. Liefert die ID einer neuen Spur. */
export function runTrack(action: TrackAction, id: string, held = false): string | undefined {
  const from = indexOf(id)
  if (from < 0) return undefined
  if (action === "double") return added(() => editSong("track_double", (s) => duplicateTrack(s, id)))
  if (action === "ghost") return added(() => editSong("track_ghost", (s) => duplicateTrack(s, id, true)))
  if (action === "delete") editSong("track_delete", (s) => deleteTrack(s, id))
  else {
    if (!held) grab(-1)
    editSong("track_move", (s) => moveTrack(s, id, Math.max(0, from + (action === "up" ? -1 : 1))), `track_move ${id}`)
  }
  return undefined
}
