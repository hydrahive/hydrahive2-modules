// Zustand der Aufnahme in einen Launchpad-Platz. Aufgenommen wird in launchRecord.ts.
import { create } from "zustand"
import type { SlotName } from "../types"

export interface PadRecorderState {
  /** `waiting`: beginnt am nächsten Taktende. `ending`: endet am nächsten Taktende, danach spielt der Platz. */
  state: "off" | "waiting" | "recording" | "ending"
  trackId: string | null
  slot: SlotName | null
}
export const PAD_OFF: PadRecorderState = { state: "off", trackId: null, slot: null }
export const usePadRecorder = create<PadRecorderState>()(() => PAD_OFF)
export const padRecording = (): boolean => usePadRecorder.getState().state !== "off"
