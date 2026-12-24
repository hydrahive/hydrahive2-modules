// Zustand der Aufnahme und ihre Einstellungen. Aufgenommen wird in recorder.ts.
import { create } from "zustand"
import type { RecordOptions } from "../../edit/record"
import type { SlotName } from "../../types"
import { recall, remember } from "../memory"

export const DELAY_MIN = -200
export const DELAY_MAX = 500

interface RecorderState extends RecordOptions {
  /** `waiting`: Die Klänge laden noch, oder es wird vorgezählt */
  state: "off" | "waiting" | "recording"
  /** Woher die laufende Aufnahme kommt: gespielte Noten oder das Mikrofon (micRecorder.ts) */
  source: "midi" | "mic"
  trackId: string | null
  /** Ausgleich in Millisekunden: So viel später als gehört kommt Gespieltes an. Die Verzögerung der Ausgabe ist schon abgezogen. */
  delayMs: number
  /** Ergebnis der letzten Aufnahme mit Fassungen: belegte Plätze und wie viele wegfielen, weil keiner frei war */
  takes: { slots: readonly SlotName[]; dropped: number } | null
}
const inRange = (ms: number) => Math.min(DELAY_MAX, Math.max(DELAY_MIN, Math.round(ms) || 0))
export const useRecorder = create<RecorderState>()(() => ({
  state: "off", source: "midi", trackId: null, mode: "overdub", range: undefined, quantize: undefined, delayMs: inRange(Number(recall("record-delay"))), takes: null,
}))

/** Gilt ab der nächsten Aufnahme. */
export function setRecordOptions({ delayMs, ...options }: Partial<RecordOptions & { delayMs: number }>): void {
  useRecorder.setState(options)
  if (delayMs === undefined) return
  useRecorder.setState({ delayMs: inRange(delayMs) })
  remember("record-delay", `${inRange(delayMs)}`)
}
