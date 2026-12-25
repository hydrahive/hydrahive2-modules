// Wo eine Note auf dem Blatt bleiben kann: im Teil des Patterns, den ihr Block zeigt, und im Tonumfang. Reine Funktionen.
import type { NoteSet } from "../../edit/noteList"
import type { Note, Part, Pattern } from "../../types"

type Range = readonly [from: number, to: number]

/** Teile des Patterns, die ein Block zeigt, je Durchlauf einer. Zeigt er es einmal ganz, zählt nur das. */
export function visibleRanges({ offset, length }: Part, pattern: Pattern): Range[] {
  const first = offset % pattern.length, rounds = Math.ceil((length + first) / pattern.length)
  const ranges = Array.from({ length: Math.min(rounds, 3) }, (_, i): Range => [i === 0 ? first : 0, Math.min(pattern.length, length + first - i * pattern.length)])
  const whole = ranges.find(([from, to]) => from === 0 && to === pattern.length)
  return whole ? [whole] : ranges
}

/** Wie weit alle Noten zusammen nach vorn (negativ) und nach hinten können, ohne vom Blatt zu fallen. Der erste Block, der eine Note zeigt, zählt. */
export function roomFor(parts: readonly Part[], pattern: Pattern, notes: NoteSet): Range {
  const ranges = parts.flatMap((p) => visibleRanges(p, pattern))
  let back = -Infinity, ahead = Infinity
  for (const [tick] of notes) {
    const [from, to] = ranges.find(([a, b]) => tick >= a && tick < b) ?? [tick, tick + 1]
    back = Math.max(back, from - tick)
    ahead = Math.min(ahead, to - 1 - tick)
  }
  return [back, ahead]
}

/** So viele ganze Rasterschritte in diese Richtung, wie Platz ist */
export function fitTicks(ticks: number, step: number, [back, ahead]: Range): number {
  return (ticks < 0 ? Math.max(ticks, -Math.floor(-back / step) * step) : Math.min(ticks, Math.floor(ahead / step) * step)) || 0
}

/** Klingt eine Note mit dem Transponieren der Spur noch im Tonumfang? */
export const sounds = (pitch: number, transpose: number): boolean => pitch + transpose >= 0 && pitch + transpose <= 127

/** Fiele eine bewegte Note auf dem Blatt mit einer anderen zusammen? `step`: Raster des Blatts */
export function collides(pattern: Pattern, moved: ReadonlyMap<Note, Note>, step: number): boolean {
  const byPitch = new Map<number, number[]>()
  for (const n of pattern.notes) if (!moved.has(n)) byPitch.set(n[2], [...(byPitch.get(n[2]) ?? []), n[0]])
  return [...moved].some(([old, n]) => old !== n && byPitch.get(n[2])?.some((tick) => Math.abs(tick - n[0]) < step / 2 && !(old[2] === n[2] && Math.abs(tick - old[0]) < step / 2)))
}
