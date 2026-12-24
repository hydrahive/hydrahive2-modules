// Gewählte Spur für Inspektor und Editoren. Sie gehört nicht zum Song und nicht in den Verlauf.
import { create } from "zustand"
import type { Song, Track } from "../types"
import { selected, useSelection } from "./selection"
import { useStudio } from "./store"

export const useTrackChoice = create<{ id: string | null }>()(() => ({ id: null }))

/** Meldet sich auch, wenn es dieselbe bleibt: Der Reiter „Automation“ kehrt dann von der Summe zu ihr zurück. */
export function chooseTrack(id: string): void {
  useTrackChoice.setState({ id })
}

/** Ohne eigene Wahl gilt die erste Spur, so ist der Inspektor nie leer. */
export const chosenTrack = (song: Song, id: string | null): Track | undefined => song.tracks.find((t) => t.id === id) ?? song.tracks[0]

/** Die Spur, auf der alle ausgewählten Blöcke liegen */
function ownerOf(song: Song | null, ids: ReadonlySet<string>): string | undefined {
  if (!song || ids.size === 0) return undefined
  const owners = song.tracks.filter((t) => (t.kind === "midi" ? t.parts : t.clips).some((x) => ids.has(x.id)))
  return owners.length === 1 ? owners[0].id : undefined
}

// Blöcke auf einer Spur ausgewählt oder dorthin verschoben: Der Inspektor zeigt diese Spur.
useSelection.subscribe(({ ids }) => {
  const owner = ownerOf(useStudio.getState().song, ids)
  if (owner) chooseTrack(owner)
})

useStudio.subscribe(({ song }, { song: before }) => {
  if (song === before) return
  // Spuren heißen in jedem Song „t1“, „t2“ …
  if (song?.id !== before?.id) return useTrackChoice.setState({ id: null })
  if (!song || !before || song.tracks === before.tracks) return
  const owner = ownerOf(song, selected())
  if (owner && owner !== ownerOf(before, selected())) return chooseTrack(owner)
  const { id } = useTrackChoice.getState()
  if (id === null || song.tracks.some((t) => t.id === id)) return
  // Gelöscht: Ihre Nachbarin rückt nach
  const place = Math.max(0, before.tracks.findIndex((t) => t.id === id))
  useTrackChoice.setState({ id: song.tracks[Math.min(place, song.tracks.length - 1)]?.id ?? null })
})
