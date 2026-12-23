// Nachträglich übernehmen: Gespieltes wird immer kurz gemerkt, auch ohne Aufnahme. Reine Funktionen.
import type { PlayEvent } from "../studio/record/playEvents"
import { takeOf, type Take, type TakeTime } from "./takes"
import type { TempoClock } from "./time"

export const BUFFER_S = 60
export const BUFFER_EVENTS = 2_000

/** Hängt ein Ereignis an und vergisst, was zu alt oder zu viel ist. */
export function rememberPlayed(buffer: readonly PlayEvent[], event: PlayEvent): readonly PlayEvent[] {
  if (!Number.isFinite(event.time)) return buffer
  return [...buffer.slice(-(BUFFER_EVENTS - 1)), event].filter((e) => e.time > event.time - BUFFER_S)
}

export interface Retrospect extends Omit<TakeTime, "start"> {
  /** Ohne Wiedergabe gespielt: Der erste Ton kommt an diese Songstelle. */
  tick: number
  clock: TempoClock
}

/**
 * Das zuletzt Gespielte als Aufnahme. Lief der Song dabei, liegt es dort, wo es gespielt wurde. Stand er still, zählt nur,
 * was seit dem letzten Stillstand kam, ab `tick` im Tempo des Songs. Beides zusammen gibt es nicht: Es gilt das Jüngere.
 */
export function retrospective(buffer: readonly PlayEvent[], { spans, end, delayMs = 0, tick, clock }: Retrospect): Take {
  const shift = delayMs / 1000
  const strikes = buffer.filter((e) => e.type === "on" && e.velocity > 0 && e.time <= end)
  const last = strikes[strikes.length - 1]
  if (!last) return { rounds: [] }
  const recent = buffer.filter((e) => e.time > end - BUFFER_S)
  const running = spans.some((s) => last.time - shift >= s.at - shift - 1e-6 && last.time - shift < s.until)
  if (running) return takeOf(recent, { spans, end, delayMs })
  // Was vor dem Ende der letzten Wiedergabe lag, gehört zu ihr und nicht zum freien Spiel danach.
  const stopped = Math.max(-Infinity, ...spans.map((s) => s.until).filter((t) => t <= last.time - shift))
  const free = recent.filter((e) => e.time - shift >= stopped)
  const first = free.find((e) => e.type === "on" && e.velocity > 0)
  if (!first) return { rounds: [] }
  const at = first.time - shift
  return takeOf(free, { spans: [{ at, until: Infinity, second: clock.toSeconds(tick), clock, jump: false }], end: Math.max(end, at + 0.001), delayMs })
}
