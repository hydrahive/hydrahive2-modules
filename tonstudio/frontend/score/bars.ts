// Takte fürs Notenblatt. Ein Taktwechsel darf im Song an jeder Stelle stehen und den Takt davor beliebig verkürzen. Schreiben lassen
// sich nur Vielfache eines Zweiunddreißigstels. Darum hat jeder Takt zwei Lagen: die im Song und die auf dem Blatt. Reine Funktionen.
import { barAt } from "../core/bars"
import { PPQ } from "../core/time"
import type { SignaturePoint } from "../types"

/** Kleinster geschriebener Notenwert: ein Zweiunddreißigstel */
export const SMALLEST = PPQ / 8
/** So viele Takte schreiben wir höchstens. Eine einzelne Note weit hinten ergäbe sonst Hunderttausende leere. */
export const MAX_BARS = 3000

export interface ScoreBar {
  /** Nummer ab 1, wie im Taktlineal */
  number: number
  /** Songstelle in Ticks */
  start: number
  end: number
  /** Lage auf dem Blatt in Ticks. Bei gewöhnlichen Songs gleich `start`. */
  at: number
  /** Geschriebene Länge, Vielfaches von `SMALLEST` */
  length: number
  num: number
  den: number
  /** Auf dem Blatt nicht so lang, wie die Taktart sagt: Meist kam ein Taktwechsel dazwischen. */
  short: boolean
}

/** Alle Takte vom Songanfang, bis `end` erreicht ist, mindestens einer. `cut`: Es wären mehr als `MAX_BARS`. */
export function scoreBars(map: readonly SignaturePoint[], end: number): { bars: ScoreBar[]; cut: boolean } {
  const bars: ScoreBar[] = []
  let tick = 0, at = 0
  do {
    if (bars.length === MAX_BARS) return { bars, cut: true }
    const { start, next, signature: { num, den } } = barAt(map, tick)
    const length = Math.max(SMALLEST, Math.floor((next - start) / SMALLEST) * SMALLEST)
    bars.push({ number: bars.length + 1, start, end: next, at, length, num, den, short: length !== (num * PPQ * 4) / den })
    tick = next
    at += length
  } while (tick < end)
  return { bars, cut: false }
}

/** Platz des Takts, in dem diese Stelle liegt. `side`: gezählt im Song (`start`) oder auf dem Blatt (`at`) */
export function barIndex(bars: readonly ScoreBar[], value: number, side: "start" | "at" = "start"): number {
  let low = 0, high = bars.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (bars[mid][side] <= value) low = mid
    else high = mid - 1
  }
  return low
}

/** Zusammengesetzte Taktart wie 6/8: Drei Achtel bilden eine Zählzeit. */
export const isCompound = ({ num, den }: Pick<ScoreBar, "num" | "den">): boolean => den >= 8 && den <= 32 && num > 3 && num % 3 === 0
/** Länge einer Gruppe, die man beim Lesen als Schlag erkennt */
export const groupOf = (bar: Pick<ScoreBar, "num" | "den">): number => (isCompound(bar) ? (3 * PPQ * 4) / bar.den : PPQ)

/** Songstelle → Stelle auf dem Blatt. Was ein verkürzter Takt nicht mehr fasst, liegt an seinem Ende. */
export function toSheet(bars: readonly ScoreBar[], tick: number): number {
  const { start, at, length } = bars[barIndex(bars, tick)]
  return at + Math.min(length, Math.max(0, tick - start))
}
/** Stelle auf dem Blatt → Songstelle, für den Sprung nach einem Klick */
export function toSong(bars: readonly ScoreBar[], sheet: number): number {
  const { start, end, at } = bars[barIndex(bars, sheet, "at")]
  return Math.min(end, start + Math.max(0, sheet - at))
}
