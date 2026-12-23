// Zeitrechnung zwischen Ticks und Sekunden über die Tempokarte. Reine Funktionen.
import type { TempoPoint } from "../types"

/** Auflösung des Song-Formats: Ticks je Viertelnote */
export const PPQ = 480
const DEFAULT_BPM = 120

interface Stretch {
  tick: number
  seconds: number
  /** Sekunden je Tick ab hier */
  rate: number
}

export interface TempoClock {
  toSeconds(tick: number): number
  /** Nicht gerundet, damit Hin- und Rückweg zusammenpassen. */
  toTicks(seconds: number): number
}

/** Rechnet die Karte einmal vor. Für viele Umrechnungen, zum Beispiel ganze Songs. */
export function tempoClock(map: readonly TempoPoint[]): TempoClock {
  const first = map[0]?.bpm ?? DEFAULT_BPM
  const stretches: Stretch[] = [{ tick: 0, seconds: 0, rate: 60 / (first * PPQ) }]
  for (const { tick, bpm } of map) {
    const last = stretches[stretches.length - 1]
    const rate = 60 / (bpm * PPQ)
    if (tick <= last.tick) last.rate = rate
    else stretches.push({ tick, seconds: last.seconds + (tick - last.tick) * last.rate, rate })
  }
  const find = (key: "tick" | "seconds", value: number): Stretch => {
    let low = 0
    let high = stretches.length - 1
    while (low < high) {
      const mid = (low + high + 1) >> 1
      if (stretches[mid][key] <= value) low = mid
      else high = mid - 1
    }
    return stretches[low]
  }
  return {
    toSeconds(tick) {
      const s = find("tick", tick)
      return s.seconds + (tick - s.tick) * s.rate
    },
    toTicks(seconds) {
      const s = find("seconds", seconds)
      return s.tick + (seconds - s.seconds) / s.rate
    },
  }
}

export function ticksToSeconds(map: readonly TempoPoint[], tick: number): number {
  return tempoClock(map).toSeconds(tick)
}

export function secondsToTicks(map: readonly TempoPoint[], seconds: number): number {
  return tempoClock(map).toTicks(seconds)
}
