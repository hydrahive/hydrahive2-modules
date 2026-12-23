// Befehle für Gruppen, gleich für Menü, Tasten und Maus. Gerechnet wird in edit/groups.ts.
import {
  addedGroups, deleteGroup, duplicateGroup, groupTracks, joinGroup, leaveGroup, moveGroup, releaseGroup, renameGroup, setGroupColor, stepGroup,
} from "../edit/groups"
import type { Song } from "../types"
import { editSong } from "./blockActions"
import { fold, folded } from "./folds"
import { grab } from "./history"
import { rowsOf, targetAt } from "./rows"
import { useStudio } from "./store"

export const GROUP_ACTIONS = ["up", "down", "double", "ghost", "release", "delete"] as const
export type GroupAction = (typeof GROUP_ACTIONS)[number]

/** Liefert die ID der neuen Gruppe. Sie ist offen, auch wenn eine gelöschte mit derselben ID eingeklappt war. */
function added(label: string, edit: (song: Song) => Song): string | undefined {
  const before = useStudio.getState().song
  editSong(label, edit)
  const { song } = useStudio.getState()
  const id = before && song ? addedGroups(before, song)[0] : undefined
  if (id !== undefined) fold(id, false)
  return id
}

export const newGroup = (tracks: Iterable<string>, name: string): string | undefined => added("group_add", (s) => groupTracks(s, tracks, name))
export const nameGroup = (id: string, name: string): void => editSong("group_rename", (s) => renameGroup(s, id, name))
export const colorGroup = (id: string, color: string | null): void => editSong("group_color", (s) => setGroupColor(s, id, color))
export const intoGroup = (tracks: Iterable<string>, id: string): void => editSong("group_join", (s) => joinGroup(s, tracks, id))
export const outOfGroup = (tracks: Iterable<string>): void => editSong("group_leave", (s) => leaveGroup(s, tracks))

/** Verschiebt die Gruppe in eine Lücke zwischen den Zeilen. */
export function dropGroup(id: string, gap: number): void {
  const { song } = useStudio.getState()
  if (!song) return
  const { index } = targetAt(rowsOf(song, folded()), gap, false, song.tracks.length)
  const before = song.tracks.slice(0, index).filter((t) => t.group !== id).length
  editSong("group_move", (s) => moveGroup(s, id, before))
}

/** `held` wie bei `runTrack`. Liefert die ID einer neuen Gruppe. */
export function runGroup(action: GroupAction, id: string, held = false): string | undefined {
  if (action === "double") return added("group_double", (s) => duplicateGroup(s, id))
  if (action === "ghost") return added("group_ghost", (s) => duplicateGroup(s, id, true))
  if (action === "release") editSong("group_release", (s) => releaseGroup(s, id))
  else if (action === "delete") editSong("group_delete", (s) => deleteGroup(s, id))
  else {
    if (!held) grab(-1)
    editSong("group_move", (s) => stepGroup(s, id, action === "up" ? -1 : 1), `group_move ${id}`)
  }
  return undefined
}
