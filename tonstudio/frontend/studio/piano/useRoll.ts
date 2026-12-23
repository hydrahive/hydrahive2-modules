import { useEffect, useMemo, useState } from "react"
import type { Song } from "../../types"
import { useSelection } from "../selection"
import { firstSpot, slotPart, useSlotView } from "../slotView"
import { useStudio } from "../store"
import { useTrackChoice } from "../trackChoice"
import { buildRoll, chosenPart, type Roll } from "./roll"

/** Zuletzt gezeigter Block, auch über den Wechsel zwischen den Editoren hinweg */
let shown = { songId: "", partId: "" }

/**
 * Was Pianorolle und Beatcomputer zeigen: den ausgewählten Block, sonst den gewählten Pattern-Platz, sonst den zuletzt
 * gezeigten Block.
 */
export function useRoll(): { song: Song; roll: Roll } | null {
  const song = useStudio((s) => s.song)
  const ids = useSelection((s) => s.ids)
  const spot = useSlotView((s) => s.spot)
  const trackId = useTrackChoice((s) => s.id)
  const [last, setLast] = useState(shown)
  // Blöcke heißen in jedem Song gleich, deshalb gehört der Song dazu.
  const found = useMemo(() => chosenPart(song, ids) ?? slotPart(song, spot)
    ?? (last.songId === song?.id ? chosenPart(song, new Set([last.partId])) : null)
    ?? slotPart(song, firstSpot(song, trackId)), [song, ids, spot, last, trackId])
  // Gedachte Blöcke stehen nicht im Song.
  const loose = !!found && !found.track.parts.includes(found.part)
  if (song && found && !loose && (last.songId !== song.id || last.partId !== found.part.id)) setLast({ songId: song.id, partId: found.part.id })
  useEffect(() => { shown = last }, [last])
  const track = found?.track
  const part = found?.part
  return useMemo(() => (song && track && part ? { song, roll: buildRoll(song, track, part, loose) } : null), [song, track, part, loose])
}
