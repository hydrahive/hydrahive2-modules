// Endloses Spielen: Ausgeschrieben wird nur ein Ausschnitt um die laufende Stelle, der mitwandert. So wächst der Aufwand
// nicht mit der Spieldauer. Reine Funktionen, Ticks im Song.
import { barAt } from "../core/bars"
import { tempoClock } from "../core/time"
import type { Loop } from "../engine/timeline"
import { activeLoop, secondsTo, type LivePlace, type LivePlan } from "./livePlan"

/** Vergisst Segmente, die vor `from` zu Ende waren. Sonst würde der Plan mit jedem Umschalten länger. */
export function pruned(plan: LivePlan, from: number): LivePlan {
  const first = plan.segments.findLastIndex((s) => s.from <= from)
  return first > 0 ? { ...plan, segments: plan.segments.slice(first) } : plan
}

/** So viel schreibt das endlose Spielen voraus. Ist die Hälfte verbraucht, geht es weiter. */
const WINDOW_S = 60
/** So viel bleibt dahinter stehen, mehr als der größte Zeitversatz einer Spur */
const BEHIND_S = 4

/** Ausschnitt des Songs, der beim endlosen Spielen ausgeschrieben wird. Ein Loop liegt immer ganz darin. */
export function windowAt(at: LivePlace): Loop {
  const { signature_map, tempo_map } = at.song
  const clock = tempoClock(tempo_map)
  const now = clock.toSeconds(at.tick)
  const from = barAt(signature_map, clock.toTicks(Math.max(0, now - BEHIND_S))).start
  const to = barAt(signature_map, clock.toTicks(now + WINDOW_S)).next
  const loop = activeLoop(at)
  return loop ? { from: Math.min(from, loop.from), to: Math.max(to, loop.to) } : { from, to }
}
export function windowFits(window: Loop, at: LivePlace): boolean {
  const loop = activeLoop(at)
  if (loop) return window.from <= Math.min(loop.from, at.tick) && window.to >= loop.to
  return window.from <= at.tick && secondsTo(at, window.to) > WINDOW_S / 2
}
