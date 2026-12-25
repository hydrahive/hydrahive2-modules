// Ein Pad der einfachen Ansicht: Der erste Klick startet, der zweite stoppt.
import { startPad, stopPad } from "../studio/launchpad"
import { useLive, type LiveTrack } from "../studio/live"
import { isPlace } from "../studio/livePlan"
import type { SlotName } from "../types"
import { stopSong } from "./easyStore"

/** `waits`: beginnt am Taktende, `ends`: hört dann auf */
export type PadLook = "idle" | "waits" | "plays" | "ends"
export function padLook(live: LiveTrack | undefined, slot: SlotName): PadLook {
  if (!live) return "idle"
  if (live.now === slot) return live.next === undefined ? "plays" : "ends"
  return live.next === slot ? "waits" : "idle"
}
/** Spielt auf einer anderen Spur nach dem nächsten Taktende noch etwas? */
export const othersPlay = (tracks: Readonly<Record<string, LiveTrack>>, trackId: string): boolean =>
  Object.entries(tracks).some(([id, { now, next }]) => id !== trackId && isPlace(next === undefined ? now : next))

export function hitPad(trackId: string, slot: SlotName): void {
  const { tracks } = useLive.getState(), live = tracks[trackId], look = padLook(live, slot)
  if (look === "idle" || look === "ends") return startPad(trackId, slot)
  // Wer es sich vor dem Start anders überlegt, behält, was gerade spielt.
  if (look === "waits" && isPlace(live.now)) return startPad(trackId, live.now)
  // Das letzte Pad beendet alles sofort, sonst liefe die Wiedergabe stumm weiter.
  if (othersPlay(tracks, trackId)) stopPad(trackId)
  else stopSong()
}
