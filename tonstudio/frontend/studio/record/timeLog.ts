// Protokoll der Wiedergabe: Welche Songstelle klang wann? Läuft immer mit, damit sich Gespieltes auch nachträglich
// übernehmen lässt. Älter als der Ringpuffer wird es nur, solange aufgenommen wird.
import { BUFFER_S } from "../../core/playBuffer"
import { logSpans } from "../../core/spanLog"
import type { Span, Timeline } from "../../engine/timeline"

let log: readonly Span[] = []
let kept = Infinity

export const timeLog = (): readonly Span[] => log
/** Ab dieser Uhrzeit bleibt alles erhalten, `Infinity`: nur das Übliche */
export const keepLogFrom = (time: number): void => { kept = time }

export function traceTime(line: Timeline | null, now: number): void {
  // Ein Start, der noch vorgezählt wird, kann sich verschieben oder ausfallen.
  const begun = log.length > 0 && log[log.length - 1].at > now ? log.filter((s) => s.at <= now) : log
  const next = logSpans(begun, line, now)
  const oldest = Math.min(now - BUFFER_S, kept)
  log = next.length > 0 && next[0].until < oldest ? next.filter((s) => s.until >= oldest) : next
}

export const clearTimeLog = (): void => { log = [] }
