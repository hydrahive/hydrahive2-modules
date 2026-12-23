// Tempokarte → Tempo-Angaben einer MIDI-Datei. MIDI kennt keine Rampen, sie werden zu feinen Stufen. Reine Funktion.
import { PPQ, tempoClock, type TempoClock } from "../core/time"
import { LIMITS } from "../edit/limits"
import type { TempoPoint } from "../types"

/** So weit darf eine Stelle auf der Rampe höchstens neben ihrer Zeit liegen, solange die Stufen reichen */
const MAX_DRIFT_S = 0.0001
/** Mikrosekunden je Viertel: 400 BPM, und mehr als drei Byte passen nicht. Langsamer als 3,58 BPM geht in MIDI nicht. */
const [FASTEST, SLOWEST] = [150_000, 0xffffff]

export interface TempoStep {
  tick: number
  /** Mikrosekunden je Viertel */
  us: number
}

/** Zusammen höchstens so viele Angaben, wie ein Song beim Einlesen fasst. Reicht das nicht, werden die Stufen gröber. */
export function tempoSteps(map: readonly TempoPoint[], limit = LIMITS.points): TempoStep[] {
  const clock = tempoClock(map)
  const extra = map.map((p, i) => stepsFor(p, map[i + 1]) - 1)
  const wanted = extra.reduce((a, b) => a + b, 0)
  const share = Math.min(1, Math.max(0, limit - map.length) / Math.max(1, wanted))
  return map.flatMap((p, i) => {
    const next = map[i + 1]
    if (!p.ramp || !next || p.bpm === next.bpm) return [{ tick: p.tick, us: toUs(60 / p.bpm) }]
    return rampSteps(clock, p.tick, next.tick, 1 + Math.floor(extra[i] * share))
  })
}

const toUs = (secondsPerQuarter: number) => Math.min(SLOWEST, Math.max(FASTEST, Math.round(secondsPerQuarter * 1_000_000)))

/**
 * Eine Stufe über h Ticks liegt in ihrer Mitte um h²/8 · |Änderung der Sekunden je Tick| daneben. Gleich lange Stufen in
 * Sekunden verteilen das gleichmäßig über die Rampe, und ihre Zahl folgt daraus.
 */
function stepsFor(p: TempoPoint, next?: TempoPoint): number {
  if (!p.ramp || !next || p.bpm === next.bpm) return 1
  const steps = Math.abs(Math.log(next.bpm / p.bpm)) * Math.sqrt((next.tick - p.tick) / (64 * MAX_DRIFT_S * Math.abs(next.bpm - p.bpm)))
  return Math.min(next.tick - p.tick, Math.max(1, Math.ceil(steps)))
}

/** Jede Stufe endet zur richtigen Zeit: Den Rundungsrest gleicht die nächste aus, er summiert sich nicht. */
function rampSteps(clock: TempoClock, from: number, to: number, count: number): TempoStep[] {
  const [start, end] = [clock.toSeconds(from), clock.toSeconds(to)]
  const ticks = new Set([from])
  for (let i = 1; i < count; i++) {
    const tick = Math.round(clock.toTicks(start + ((end - start) * i) / count))
    if (tick > from && tick < to) ticks.add(tick)
  }
  const edges = [...ticks, to]
  let rest = 0
  return edges.slice(0, -1).map((tick, i) => {
    const quarters = (edges[i + 1] - tick) / PPQ
    const wanted = clock.toSeconds(edges[i + 1]) - clock.toSeconds(tick)
    const us = toUs((wanted + rest) / quarters)
    // Was MIDI nicht ausdrücken kann, holt keine spätere Stufe auf
    rest = us === SLOWEST || us === FASTEST ? 0 : rest + wanted - (us / 1_000_000) * quarters
    return { tick, us }
  })
}
