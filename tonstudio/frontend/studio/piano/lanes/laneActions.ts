// Änderungen aus den Leisten. Jede ist ein Schritt im Verlauf.
import { eraseEvents, eventsWithin, withEvents, type LaneEdit } from "../../../edit/lanes"
import { withNotes, type NoteEdit } from "../../../edit/noteList"
import { editSong } from "../../blockActions"
import { useStudio } from "../../store"
import { chooseNotes } from "../noteSelection"
import { laneOf, type LaneId } from "./laneModel"

/** Die Noten sind danach neue Objekte. Eine Auswahl wandert mit. */
export function saveVelocity(patternId: string, edit: NoteEdit): void {
  const { song } = useStudio.getState()
  editSong("lane_velocity", (s) => withNotes(s, patternId, edit.notes))
  // Abgewiesen (eingefrorene Spur): Die alten Noten stehen noch da und bleiben ausgewählt.
  if (edit.chosen.size > 0 && useStudio.getState().song !== song) chooseNotes(patternId, edit.chosen)
}

export function saveLane(patternId: string, id: LaneId, edit: LaneEdit, erased: boolean): void {
  const next = (s: Parameters<typeof withEvents>[0]) => withEvents(s, patternId, edit.events)
  if (erased) editSong("lane_erase", next)
  else if (id === "bend") editSong("lane_bend", next)
  else if (id === "cc64") editSong("lane_pedal", next)
  else editSong("lane_draw", next)
}

/** Löscht alle Werte einer Leiste im Block. */
export function clearLane(patternId: string, id: LaneId): void {
  const pattern = useStudio.getState().song?.patterns[patternId]
  const lane = laneOf(id)
  if (!pattern || !lane) return
  saveLane(patternId, id, eraseEvents(pattern, lane, eventsWithin(pattern, lane, { from: 0, to: Infinity })), true)
}
