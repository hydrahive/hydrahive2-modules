// Springen von Abschnitt zu Abschnitt. Es zählt nur, wo Abschnitte beginnen: Sie dürfen Lücken lassen. Reine Funktionen.
import type { Section } from "../types"

/** Songstellen kommen aus Sekunden zurückgerechnet und liegen einen Hauch neben dem ganzen Tick. */
const TOLERANCE = 1e-6

/** Anfänge der Abschnitte vor dem Songende, aufsteigend und ohne Doppelte */
export function sectionStarts(sections: readonly Section[], end: number): number[] {
  return [...new Set(sections.map((s) => s.tick_start))].filter((tick) => tick < end).sort((a, b) => a - b)
}

/** Anfang dieses Abschnitts. Liegt er höchstens `grace` Ticks zurück, der davor. Vor dem ersten geht es an den Songanfang. */
export function sectionBefore(starts: readonly number[], tick: number, grace = 0): number {
  return starts.findLast((s) => tick - s > grace + 2 * TOLERANCE) ?? 0
}

/** `null` im letzten Abschnitt */
export function sectionAfter(starts: readonly number[], tick: number): number | null {
  return starts.find((s) => s > tick + TOLERANCE) ?? null
}
