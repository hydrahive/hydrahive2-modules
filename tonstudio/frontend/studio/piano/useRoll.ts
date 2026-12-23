import { useEffect, useMemo, useState } from "react"
import type { Song } from "../../types"
import { useSelection } from "../selection"
import { useStudio } from "../store"
import { buildRoll, chosenPart, type Roll } from "./roll"

/** Zuletzt gezeigter Block, auch über den Wechsel zwischen den Editoren hinweg */
let shown = { songId: "", partId: "" }

/** Der ausgewählte Block für Pianorolle und Beatcomputer. Ohne Auswahl bleibt der zuletzt gezeigte stehen. */
export function useRoll(): { song: Song; roll: Roll } | null {
  const song = useStudio((s) => s.song)
  const ids = useSelection((s) => s.ids)
  const [last, setLast] = useState(shown)
  // Blöcke heißen in jedem Song gleich, deshalb gehört der Song dazu.
  const found = chosenPart(song, ids) ?? (last.songId === song?.id ? chosenPart(song, new Set([last.partId])) : null)
  if (song && found && (last.songId !== song.id || last.partId !== found.part.id)) setLast({ songId: song.id, partId: found.part.id })
  useEffect(() => { shown = last }, [last])
  const track = found?.track
  const part = found?.part
  return useMemo(() => (song && track && part ? { song, roll: buildRoll(song, track, part) } : null), [song, track, part])
}
