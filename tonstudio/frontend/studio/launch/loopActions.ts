// Befehle für Audio-Loops auf den Pads. Gerechnet wird in edit/loops.ts, ein Zug am Regler ist ein Schritt im Verlauf.
import { create } from "zustand"
import { changeLoop, clearLoop, loopOn, newLoop, putLoop, suggestBars } from "../../edit/loops"
import { SLOTS } from "../../edit/limits"
import { shortName } from "../../edit/tracks"
import type { AudioLoop, AudioTrack, LibraryItem, SlotName, Song } from "../../types"
import { trimmed, type Edge } from "../beat/sampleModel"
import { editSong } from "../blockActions"
import { useStudio } from "../store"
import { newTrack } from "../trackActions"
import { chooseTrack } from "../trackChoice"

/** Pad, dessen Loop neben dem Gerät steht */
export interface LoopSpot {
  trackId: string
  slot: SlotName
}
export const useLoopSpot = create<{ spot: LoopSpot | null }>()(() => ({ spot: null }))
export function showLoop(spot: LoopSpot | null): void {
  if (spot) chooseTrack(spot.trackId)
  useLoopSpot.setState({ spot })
}
// Spuren heißen in jedem Song „t1“, „t2“ …
useStudio.subscribe(({ song }, { song: before }) => { if (song?.id !== before?.id) showLoop(null) })

const audioTrack = (song: Song | null, id: string) => song?.tracks.find((t): t is AudioTrack => t.id === id && t.kind === "audio")
/** Der gezeigte Loop, `null`: Die Spur gibt es nicht mehr. Ein leeres Pad hat keinen `loop`. */
export function loopAt(song: Song, spot: LoopSpot | null): { track: AudioTrack; slot: SlotName; loop: AudioLoop | undefined } | null {
  const track = spot && audioTrack(song, spot.trackId)
  return track ? { track, slot: spot.slot, loop: loopOn(track, spot.slot) } : null
}

/** Neue Spur für Loops. Ihr erstes Pad steht gleich zum Belegen bereit. */
export function addLoopTrack(name: string): string | undefined {
  const id = newTrack("audio", shortName(name))
  if (id) showLoop({ trackId: id, slot: SLOTS[0] })
  return id
}

/** Legt eine Datei auf das Pad. Die Lautstärke bleibt beim Tauschen, Ausschnitt und Takte gehören zur alten Datei. */
export const setLoopFile = ({ trackId, slot }: LoopSpot, { source_rel, duration }: LibraryItem): void => editSong("loop_set", (s) => {
  const old = loopOn(audioTrack(s, trackId), slot)
  if (old?.source_rel === source_rel) return s
  return putLoop(s, trackId, slot, { ...newLoop(source_rel, suggestBars(s, duration ?? 0)), gain_db: old?.gain_db ?? 0 })
})
export const dropLoop = ({ trackId, slot }: LoopSpot): void => editSong("loop_clear", (s) => clearLoop(s, trackId, slot))
export const setLoopBars = ({ trackId, slot }: LoopSpot, bars: number): void => editSong("loop_bars", (s) => changeLoop(s, trackId, slot, { bars }))
export const setLoopGain = ({ trackId, slot }: LoopSpot, gain_db: number): void =>
  editSong("loop_gain", (s) => changeLoop(s, trackId, slot, { gain_db }), `loop-gain-${trackId}-${slot}`)
export const trimLoop = ({ trackId, slot }: LoopSpot, edge: Edge, seconds: number, duration: number | null): void => editSong("loop_trim", (s) => {
  const loop = loopOn(audioTrack(s, trackId), slot)
  return loop ? changeLoop(s, trackId, slot, trimmed(loop, duration, edge, seconds)) : s
}, `loop-${edge}-${trackId}-${slot}`)
export const wholeLoop = ({ trackId, slot }: LoopSpot): void => editSong("loop_trim", (s) => changeLoop(s, trackId, slot, { start_s: 0, end_s: null }))
