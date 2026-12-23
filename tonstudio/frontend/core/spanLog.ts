// Protokoll der Zeitachse: Welche Songstelle klang wann? Der Ablaufplaner vergisst Abschnitte nach zwei Sekunden, eine
// Aufnahme braucht alle. Reine Funktionen, das Protokoll ist nach Uhrzeit sortiert und ohne Überschneidung.
import { secondIn, type Span, type Timeline } from "../engine/timeline"

/** Trägt nach, was bis `now` begonnen hat. Oft genug aufrufen, mindestens einmal je Sekunde. `null`: Es läuft nichts mehr. */
export function logSpans(log: readonly Span[], line: Timeline | null, now: number): readonly Span[] {
  const last = log[log.length - 1]
  if (!line) return last && last.until > now ? [...log.slice(0, -1), { ...last, until: Math.max(last.at, now) }] : log
  const out = [...log]
  let next = last
  if (!last || last.at < line.start) {
    // Neu gestartet oder gesprungen: Der alte Abschnitt endet, wo die neue Zeitachse beginnt.
    if (last && last.until > line.start) out[out.length - 1] = { ...last, until: line.start }
    next = line.spanAt(line.start)
    if (next.at > now && last) return log
    out.push(next)
  }
  while (next.until <= now) out.push(next = line.spanAt(next.until))
  return out.length === log.length && out[out.length - 1] === last ? log : out
}

/** Der Teil zwischen zwei Uhrzeiten. Angeschnittene Abschnitte beginnen mitten im Song an der richtigen Stelle. */
export function cutSpans(log: readonly Span[], from: number, to: number): Span[] {
  return log.filter((s) => s.until > from && s.at < to).map((s) => {
    const at = Math.max(s.at, from)
    return { ...s, at, second: secondIn(s, at), until: Math.min(s.until, to), jump: s.jump && at === s.at }
  })
}
