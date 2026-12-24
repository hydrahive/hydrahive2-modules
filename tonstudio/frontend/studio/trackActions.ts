// Befehle für Spuren, gleich für Menü, Tasten und Maus. Gerechnet wird in edit/tracks.ts.
import { addedTracks, addTrack, deleteTrack, duplicateTrack, moveTrack, renameTrack, setTrackColor } from "../edit/tracks"
import { stepTrack } from "../edit/groups"
import { editSong } from "./blockActions"
import { folded } from "./folds"
import { grab } from "./history"
import { placeFor } from "./reorder"
import { rowsOf, targetAt } from "./rows"
import { useStudio } from "./store"
import { chooseTrack } from "./trackChoice"
import { isFrozen, toggleFrozen } from "./trackEdits"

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

export const newTrack = (kind: "midi" | "drums" | "audio", name: string): string | undefined =>
  added(() => editSong("track_add", (s) => addTrack(s, { kind, name })))

export const nameTrack = (id: string, name: string): void => editSong("track_rename", (s) => renameTrack(s, id, name))
export const colorTrack = (id: string, color: string | null): void => editSong("track_color", (s) => setTrackColor(s, id, color))

/** Friert eine Spur ein oder taut sie auf. */
export function freezeOrThaw(id: string): void {
  const track = useStudio.getState().song?.tracks.find((t) => t.id === id)
  if (isFrozen(track)) editSong("track_thaw", (s) => toggleFrozen(s, id))
  else editSong("track_freeze", (s) => toggleFrozen(s, id))
}

/** Verschiebt in eine Lücke zwischen den Zeilen, 0 ist vor der ersten. `over` wie bei `targetAt` */
export function dropTrack(id: string, gap: number, over = false): void {
  const { song } = useStudio.getState()
  const from = indexOf(id)
  if (!song || from < 0) return
  const { index, group } = targetAt(rowsOf(song, folded()), gap, over, song.tracks.length)
  editSong("track_move", (s) => moveTrack(s, id, placeFor(from, index), group))
}

/** `held`: Die Taste wird gehalten, dann bleibt es ein Schritt. Liefert die ID einer neuen Spur. */
export function runTrack(action: TrackAction, id: string, held = false): string | undefined {
  if (indexOf(id) < 0) return undefined
  if (action === "double") return added(() => editSong("track_double", (s) => duplicateTrack(s, id)))
  if (action === "ghost") return added(() => editSong("track_ghost", (s) => duplicateTrack(s, id, true)))
  if (action === "delete") editSong("track_delete", (s) => deleteTrack(s, id))
  else {
    if (!held) grab(-1)
    editSong("track_move", (s) => stepTrack(s, id, action === "up" ? -1 : 1, folded()), `track_move ${id}`)
  }
  return undefined
}
