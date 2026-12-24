// Zustand der Mikrofon-Aufnahme und ihre Einstellungen. Aufgenommen wird in micRecorder.ts, hochgeladen in micUploads.ts.
import { create } from "zustand"
import type { MicError } from "../../engine/micErrors"
import { MIC_DEFAULTS, type MicSettings } from "../../engine/microphone"
import { recall, remember } from "../memory"

/** Aufnahme, die noch nicht auf dem Server ist */
export interface MicJob {
  id: number
  trackName: string
  state: "uploading" | "failed"
  /** Anteil, der oben ist */
  share: number
  error: unknown
}

/** Was aus der letzten Aufnahme wurde */
export interface MicResult {
  trackName: string
  /** `empty`: Es kam nichts zusammen, etwa außerhalb von Ein- und Ausstieg. `library`: Der Song oder die Spur ist nicht mehr da. */
  place: "track" | "library" | "empty"
  /** Namen der Dateien, die nur in der Bibliothek liegen */
  kept: string[]
  /** Sekunden, die fehlten und jetzt Stille sind */
  missing: number
  clipped: boolean
  /** Warum die Aufnahme von selbst endete */
  ended: MicError | null
}

/** Alles gut: Das muss niemand wegklicken. */
export const isPlain = ({ place, kept, missing, clipped, ended }: MicResult): boolean => place === "track" && kept.length === 0 && missing === 0 && !clipped && !ended

interface MicState {
  settings: MicSettings
  /** Mithören. Wird nicht gemerkt: Über Lautsprecher pfeift es sofort. */
  monitor: boolean
  testing: boolean
  /** Das Mikrofon ging nicht auf. */
  error: unknown
  jobs: readonly MicJob[]
  result: MicResult | null
}

function remembered(): MicSettings {
  let old: Partial<Record<keyof MicSettings, unknown>> | null = null
  try { old = JSON.parse(recall("mic") || "{}") } catch { /* unlesbar, dann eben die Vorgaben */ }
  const on = (name: "stereo" | "echoCancellation" | "noiseSuppression" | "autoGainControl") => ({ [name]: old?.[name] === true })
  return {
    ...MIC_DEFAULTS, ...on("stereo"), ...on("echoCancellation"), ...on("noiseSuppression"), ...on("autoGainControl"),
    ...(typeof old?.deviceId === "string" && old.deviceId ? { deviceId: old.deviceId } : {}),
  }
}
export const useMic = create<MicState>()(() => ({ settings: remembered(), monitor: false, testing: false, error: null, jobs: [], result: null }))

/** Gilt ab der nächsten Aufnahme. */
export function setMicSettings(change: Partial<MicSettings>): void {
  const settings = { ...useMic.getState().settings, ...change }
  useMic.setState({ settings })
  remember("mic", JSON.stringify(settings))
}
