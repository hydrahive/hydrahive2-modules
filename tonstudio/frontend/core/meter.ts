// Zählzeiten aus der Taktkarte. Eine Zählzeit ist der Nenner des Takts (Viertel bei 4/4, Achtel bei 6/8), betont ist die
// Eins. Ein Taktwechsel beginnt immer einen neuen Takt. Reine Funktionen.
import type { SignaturePoint } from "../types"
import { PPQ } from "./time"

export interface Beat {
  tick: number
  /** Die Eins eines Takts */
  accent: boolean
}

/** Songstellen kommen aus Sekunden zurückgerechnet und liegen einen Hauch neben dem ganzen Tick. */
const TOLERANCE = 1e-6

interface Segment {
  start: number
  /** Beginn des nächsten Takts mit anderer Taktart */
  end: number
  num: number
  /** Ticks je Zählzeit */
  beat: number
}

function segment(map: readonly SignaturePoint[], index: number): Segment {
  const { num, den } = map[index] ?? { num: 4, den: 4 }
  return { start: index === 0 ? 0 : map[index].tick, end: map[index + 1]?.tick ?? Infinity, num, beat: (PPQ * 4) / den }
}

function indexAt(map: readonly SignaturePoint[], tick: number): number {
  let low = 0
  let high = Math.max(0, map.length - 1)
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (map[mid].tick <= tick) low = mid
    else high = mid - 1
  }
  return low
}

/** Zählzeiten von `from` bis vor `to` */
export function beatsBetween(map: readonly SignaturePoint[], from: number, to: number): Beat[] {
  const out: Beat[] = []
  for (let i = indexAt(map, from); ; i++) {
    const { start, end, num, beat } = segment(map, i)
    for (let k = Math.max(0, Math.ceil((from - TOLERANCE - start) / beat)); ; k++) {
      const tick = start + k * beat
      if (tick >= end) break
      if (tick >= to - TOLERANCE) return out
      out.push({ tick, accent: k % num === 0 })
    }
  }
}

/**
 * Zählzeiten zum Vorzählen: `bars` ganze Takte vor `tick`, in der Taktart dieser Stelle und auf ihrem Raster. Beim Start
 * auf der Drei zählt es also 3 4 1 2, dann kommt die Drei. Die Ticks dürfen vor dem Songanfang liegen.
 */
export function countInBeats(map: readonly SignaturePoint[], tick: number, bars: number): { beats: Beat[]; length: number } {
  const { start, num, beat } = segment(map, indexAt(map, tick + TOLERANCE))
  const length = bars * num * beat
  const first = Math.ceil((tick - length - TOLERANCE - start) / beat)
  const beats = Array.from({ length: bars * num }, (_, i): Beat => {
    const k = first + i
    return { tick: start + k * beat, accent: ((k % num) + num) % num === 0 }
  })
  return { beats, length }
}
