// Takte zählen: Songstelle als Takt.Schlag.Tick und die Taktstriche davor und danach. Ein Taktwechsel beginnt immer
// einen neuen Takt, auch wenn der alte dadurch kürzer ausfällt. Reine Funktionen.
import type { SignaturePoint } from "../types"
import { PPQ } from "./time"

/** Songstellen kommen aus Sekunden zurückgerechnet und liegen einen Hauch neben dem ganzen Tick. */
const TOLERANCE = 1e-6

export interface BarPosition {
  /** Alle drei wie angezeigt: Takt und Schlag ab 1, Tick ab 0 */
  bar: number
  beat: number
  tick: number
  /** Taktstriche dieses und des nächsten Takts, in Ticks */
  start: number
  next: number
  signature: { num: number; den: number }
}

export function barAt(map: readonly SignaturePoint[], at: number): BarPosition {
  const tick = Math.max(0, at) + TOLERANCE
  let bar = 1
  for (let i = 0; ; i++) {
    const { num, den } = map[i] ?? { num: 4, den: 4 }
    const from = i === 0 ? 0 : map[i].tick
    const to = map[i + 1]?.tick ?? Infinity
    const beat = (PPQ * 4) / den
    const length = num * beat
    if (tick >= to) {
      bar += Math.ceil((to - from) / length)
      continue
    }
    const index = Math.floor((tick - from) / length)
    const start = from + index * length
    const inBar = tick - start
    return {
      bar: bar + index, beat: Math.floor(inBar / beat) + 1, tick: Math.floor(inBar % beat),
      start, next: Math.min(start + length, to), signature: { num, den },
    }
  }
}

/** Taktstrich für „ein Takt zurück“. Liegt der Anfang des Takts höchstens `grace` Ticks zurück, der davor. */
export function barBefore(map: readonly SignaturePoint[], tick: number, grace = 0): number {
  const { start } = barAt(map, tick)
  return tick - start > grace + 2 * TOLERANCE || start === 0 ? start : barAt(map, start - 1).start
}

/** Taktstrich, an dem dieser Takt beginnt. Gezählt wird ab 1, wie angezeigt. */
export function barStart(map: readonly SignaturePoint[], bar: number): number {
  let left = Math.max(1, bar) - 1
  for (let i = 0; ; i++) {
    const { num, den } = map[i] ?? { num: 4, den: 4 }
    const from = i === 0 ? 0 : map[i].tick
    const length = (num * PPQ * 4) / den
    const bars = i + 1 < map.length ? Math.ceil((map[i + 1].tick - from) / length) : Infinity
    if (left < bars) return from + left * length
    left -= bars
  }
}
