import { useEffect, useMemo, useState } from "react"
import type { Song } from "../../types"
import { useSelection } from "../selection"
import { bareSpot, firstSpot, slotPart, useSlotView, type SlotSpot } from "../slotView"
import { useStudio } from "../store"
import { useTrackChoice } from "../trackChoice"
import { buildRoll, chosenPart, type Roll } from "./roll"

/** Zuletzt gezeigter Block, auch über den Wechsel zwischen den Editoren hinweg */
let shown = { songId: "", partId: "" }

/**
 * Was Pianorolle und Beatcomputer zeigen: den ausgewählten Block, sonst den gewählten Pattern-Platz, sonst den zuletzt
 * gezeigten Block. Ist eine Spur gewählt, die nur noch Plätze hat, zeigen sie deren Patterns: Anders käme man nicht heran.
 */
export function shownPart(song: Song | null, ids: ReadonlySet<string>, spot: SlotSpot | null, lastId: string | null, trackId: string | null) {
  const bare = bareSpot(song, trackId)
  return chosenPart(song, ids) ?? slotPart(song, bare && spot?.trackId !== trackId ? bare : spot) ?? slotPart(song, bare) ?? (lastId === null ? null : chosenPart(song, new Set([lastId]))) ?? slotPart(song, firstSpot(song, trackId))
}

export function useRoll(): { song: Song; roll: Roll } | null {
  const song = useStudio((s) => s.song)
  const ids = useSelection((s) => s.ids)
  const spot = useSlotView((s) => s.spot)
  const trackId = useTrackChoice((s) => s.id)
  const [last, setLast] = useState(shown)
  // Blöcke heißen in jedem Song gleich, deshalb gehört der Song dazu.
  const found = useMemo(() => shownPart(song, ids, spot, last.songId === song?.id ? last.partId : null, trackId), [song, ids, spot, last, trackId])
  // Gedachte Blöcke stehen nicht im Song.
  const loose = !!found && !found.track.parts.includes(found.part)
  if (song && found && !loose && (last.songId !== song.id || last.partId !== found.part.id)) setLast({ songId: song.id, partId: found.part.id })
  useEffect(() => { shown = last }, [last])
  const track = found?.track
  const part = found?.part
  return useMemo(() => (song && track && part ? { song, roll: buildRoll(song, track, part, loose) } : null), [song, track, part, loose])
}
