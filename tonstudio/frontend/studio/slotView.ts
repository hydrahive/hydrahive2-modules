// Welcher Pattern-Platz im Editor steht. So lässt sich auch ein Pattern bearbeiten, das noch in keinem Block liegt. Gehört
// nicht zum Song. Wer einen Block auswählt, sieht wieder den Block.
import { create } from "zustand"
import { SLOTS } from "../edit/limits"
import { isStatePart } from "../edit/seamState"
import type { MidiTrack, Part, SlotName, Song } from "../types"
import { select, useSelection } from "./selection"
import { useStudio } from "./store"
import { chooseTrack } from "./trackChoice"

export interface SlotSpot {
  songId: string
  trackId: string
  slot: SlotName
}
export const useSlotView = create<{ spot: SlotSpot | null }>()(() => ({ spot: null }))

export function showSlot(spot: SlotSpot): void {
  select([])
  chooseTrack(spot.trackId)
  useSlotView.setState({ spot })
}
useSelection.subscribe(({ ids }) => {
  if (ids.size > 0 && useSlotView.getState().spot) useSlotView.setState({ spot: null })
})

/** Der erste belegte Platz einer Spur: So bleiben ihre Patterns erreichbar, auch wenn sie keinen Block mehr hat. */
export function firstSpot(song: Song | null, trackId: string | null): SlotSpot | null {
  const track = song?.tracks.find((t) => t.id === trackId)
  const slot = track?.kind === "midi" ? SLOTS.find((s) => track.slots?.[s] !== undefined) : undefined
  return song && track && slot ? { songId: song.id, trackId: track.id, slot } : null
}

/** Der erste Platz einer Spur, die nur noch Plätze und keinen Block zum Anklicken hat */
export function bareSpot(song: Song | null, trackId: string | null): SlotSpot | null {
  const track = song?.tracks.find((t) => t.id === trackId)
  return song && track?.kind === "midi" && track.parts.every((p) => isStatePart(song.patterns, p)) ? firstSpot(song, trackId) : null
}

/** Wahl in der Spurliste. Hat die Spur nur Plätze, geht die Auswahl der Blöcke auf: Der Editor zeigt dann ihre Patterns. */
export function pickTrack(id: string): void {
  chooseTrack(id)
  if (bareSpot(useStudio.getState().song, id)) select([])
}

/** Kein Block im Song hat so eine ID, die Prüfung des Servers lässt sie aber zu. Gespeichert wird sie nie. */
const LOOSE = "slot"

/**
 * Block zum gezeigten Platz: der erste auf der Spur mit diesem Pattern. Gibt es keinen, steht ein gedachter am Songanfang,
 * er zeigt genau einmal das ganze Pattern (`loose`). `null`: Den Platz gibt es nicht mehr.
 */
export function slotPart(song: Song | null, spot: SlotSpot | null): { track: MidiTrack; part: Part; loose: boolean } | null {
  if (!song || !spot || spot.songId !== song.id) return null
  const track = song.tracks.find((t): t is MidiTrack => t.id === spot.trackId && t.kind === "midi")
  const pattern_id = track?.slots?.[spot.slot]
  const pattern = pattern_id === undefined ? undefined : song.patterns[pattern_id]
  if (!track || pattern_id === undefined || !pattern) return null
  const real = track.parts.find((p) => p.pattern_id === pattern_id && !isStatePart(song.patterns, p))
  if (real) return { track, part: real, loose: false }
  return { track, part: { id: `${LOOSE}-${track.id}-${spot.slot}`, pattern_id, tick_start: 0, length: pattern.length, offset: 0, mute: false }, loose: true }
}
