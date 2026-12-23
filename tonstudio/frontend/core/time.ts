// Zeitrechnung zwischen Ticks und Sekunden über die Tempokarte. Reine Funktionen.
import type { TempoPoint } from "../types"

/** Auflösung des Song-Formats: Ticks je Viertelnote */
export const PPQ = 480
const DEFAULT_BPM = 120
/** Songstellen kommen aus Sekunden zurückgerechnet und liegen einen Hauch neben dem ganzen Tick. */
const TOLERANCE = 1e-6

/** Stück der Karte, in dem das Tempo gleich bleibt oder gleichmäßig läuft */
interface Stretch {
  tick: number
  seconds: number
  /** Sekunden je Tick am Anfang */
  rate: number
  /** Änderung des Tempos je Tick im Verhältnis zum Anfangstempo, 0 bei festem Tempo */
  slope: number
}

export interface TempoClock {
  toSeconds(tick: number): number
  /** Nicht gerundet, damit Hin- und Rückweg zusammenpassen. */
  toTicks(seconds: number): number
}

// Auf einer Rampe wächst das Tempo mit x Ticks auf das (1 + slope·x)-Fache. Die Zeit ist das Integral über
// rate / (1 + slope·x), ein Logarithmus. log1p und expm1 bleiben auch bei fast gleichem Tempo genau, wo ln(1 + u) / u
// alle Stellen verlöre. Vor dem Stück (nur vor dem Songanfang möglich) gilt sein Anfangstempo.
function elapsed({ rate, slope }: Stretch, x: number): number {
  const u = slope * x
  return u === 0 || x < 0 ? x * rate : x * rate * (Math.log1p(u) / u)
}
function covered({ rate, slope }: Stretch, seconds: number): number {
  const x = seconds / rate
  const v = slope * x
  return v === 0 || x < 0 ? x : x * (Math.expm1(v) / v)
}

/** Rechnet die Karte einmal vor. Für viele Umrechnungen, zum Beispiel ganze Songs. */
export function tempoClock(map: readonly TempoPoint[]): TempoClock {
  const points: TempoPoint[] = [{ tick: 0, bpm: map[0]?.bpm ?? DEFAULT_BPM }]
  for (const p of map) {
    const last = points[points.length - 1]
    if (p.tick <= last.tick) points[points.length - 1] = { ...p, tick: last.tick }
    else points.push(p)
  }
  const stretches: Stretch[] = []
  points.forEach(({ tick, bpm, ramp }, i) => {
    const next = points[i + 1]
    const last = stretches[i - 1]
    const seconds = last ? last.seconds + elapsed(last, tick - last.tick) : 0
    stretches.push({ tick, seconds, rate: 60 / (bpm * PPQ), slope: ramp && next ? (next.bpm - bpm) / bpm / (next.tick - tick) : 0 })
  })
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
      return s.seconds + elapsed(s, tick - s.tick)
    },
    toTicks(seconds) {
      const s = find("seconds", seconds)
      return s.tick + covered(s, seconds - s.seconds)
    },
  }
}

export function ticksToSeconds(map: readonly TempoPoint[], tick: number): number {
  return tempoClock(map).toSeconds(tick)
}

export function secondsToTicks(map: readonly TempoPoint[], seconds: number): number {
  return tempoClock(map).toTicks(seconds)
}

/** Stelle in der Tempokarte, deren Eintrag bei `tick` gilt */
export const tempoIndex = (map: readonly TempoPoint[], tick: number): number =>
  Math.max(0, map.findLastIndex((p) => p.tick <= tick + TOLERANCE))

/** Tempo an einer Songstelle, auf einer Rampe der Wert dazwischen */
export function tempoAt(map: readonly TempoPoint[], tick: number): number {
  const index = tempoIndex(map, tick)
  const [point, next] = [map[index], map[index + 1]]
  if (!point) return DEFAULT_BPM
  if (!point.ramp || !next) return point.bpm
  const share = Math.min(1, Math.max(0, tick - point.tick) / (next.tick - point.tick))
  return point.bpm + (next.bpm - point.bpm) * share
}

/**
 * Schneidet `from` bis vor `to` aus der Karte, die Ticks bleiben. Der erste Punkt steht bei `from` mit dem Tempo, das
 * dort gilt, auch mitten in einer Rampe. Läuft am Ende eine Rampe, steht ihr Endtempo einen Tick vor `to` als eigener
 * Punkt: Sonst liefe sie auf das zu, was hinter dem Schnitt folgt. Dieser letzte Tick hat festes Tempo.
 */
export function cutTempo(map: readonly TempoPoint[], from: number, to = Infinity): TempoPoint[] {
  const first = map[tempoIndex(map, from)]
  const start: TempoPoint = first?.tick === from ? first : { ...first, tick: from, bpm: tempoAt(map, from) }
  const out = [start, ...map.filter((p) => p.tick > from && p.tick < to)]
  const last = out[out.length - 1]
  if (!last.ramp || to === Infinity) return out
  const { ramp: _, ...fixed } = last
  const runs = map.some((p) => p.tick >= to)
  if (!runs || to - 1 <= last.tick) return [...out.slice(0, -1), fixed]
  return [...out, { tick: to - 1, bpm: tempoAt(map, to - 1) }]
}
