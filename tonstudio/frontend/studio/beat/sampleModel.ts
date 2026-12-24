// Ausschnitt eines Samples, reine Funktionen
import type { Pad } from "../../types"

/** Kürzer wird kein Ausschnitt, sonst bliebe nur ein Knacken. */
export const MIN_CUT_S = 0.01
export type Edge = "start" | "end"
type Range = Pick<Pad, "start_s" | "end_s">

/** Neuer Anfang oder neues Ende in den Grenzen der Datei. Am Schluss der Datei steht `null`. `duration`: `null`, wenn unbekannt */
export function trimmed({ start_s, end_s }: Range, duration: number | null, edge: Edge, seconds: number): Pick<Pad, "start_s"> | Pick<Pad, "end_s"> {
  const last = duration ?? Infinity
  if (edge === "start") return { start_s: Math.max(0, Math.min(seconds, (end_s ?? last) - MIN_CUT_S)) }
  return { end_s: seconds >= last ? null : Math.max(seconds, start_s + MIN_CUT_S) }
}

/** Bereich der vergrößerten Ansicht: der Ausschnitt mit etwas Rand */
export function closeUp({ start_s, end_s }: Range, duration: number): { from: number; to: number } {
  const end = Math.min(duration, end_s ?? duration)
  const margin = Math.max(0.02, (end - start_s) * 0.15)
  return { from: Math.max(0, start_s - margin), to: Math.min(duration, end + margin) }
}

/** Andere Tonhöhen derselben Gruppe. Sie schneiden sich gegenseitig ab. */
export const sameGroup = (pads: Partial<Record<string, Pad>> | undefined, pitch: number): number[] => {
  const group = pads?.[pitch]?.choke
  return group ? Object.keys(pads!).map(Number).filter((p) => p !== pitch && pads![p]!.choke === group) : []
}
