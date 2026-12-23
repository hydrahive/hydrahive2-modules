// Welche Noten eines Blocks liegen im Ausschnitt? Gleiche Regeln wie core/place.ts, aber ohne den ganzen Block
// auszuschreiben. Reine Funktionen.
import type { Part, Pattern } from "../../types"

export interface NoteIndex {
  /** Aufsteigend, die anderen Felder in derselben Reihenfolge */
  ticks: Float64Array
  durations: Float64Array
  pitches: Uint8Array
  longest: number
  low: number
  high: number
}

/** So viele Durchläufe zurück wird nach Tönen gesucht, die in den Ausschnitt hineinklingen. */
const MAX_BACK = 64
const known = new WeakMap<Pattern["notes"], NoteIndex>()

/** Einmal je Notenliste gerechnet. Der Song ist unveränderlich, gleiche Liste heißt gleicher Inhalt. */
export function noteIndex(pattern: Pattern): NoteIndex {
  const found = known.get(pattern.notes)
  if (found) return found
  const sorted = [...pattern.notes].sort((a, b) => a[0] - b[0])
  const index: NoteIndex = {
    ticks: Float64Array.from(sorted, (n) => n[0]),
    durations: Float64Array.from(sorted, (n) => n[1]),
    pitches: Uint8Array.from(sorted, (n) => n[2]),
    longest: sorted.reduce((m, n) => Math.max(m, n[1]), 0),
    low: sorted.reduce((m, n) => Math.min(m, n[2]), 127),
    high: sorted.reduce((m, n) => Math.max(m, n[2]), 0),
  }
  known.set(pattern.notes, index)
  return index
}

function lowerBound(list: Float64Array, value: number): number {
  let low = 0
  let high = list.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (list[mid] < value) low = mid + 1
    else high = mid
  }
  return low
}

/** Song-Ticks, an denen das Pattern im Block neu beginnt, ohne den Blockanfang */
export function repeatTicks(part: Part, length: number, from: number, to: number): number[] {
  const base = part.tick_start - (part.offset % length)
  const end = Math.min(to, part.tick_start + part.length)
  const out: number[] = []
  for (let k = Math.max(1, Math.ceil((from - base) / length)); base + k * length < end; k++) out.push(base + k * length)
  return out
}

/**
 * Ruft `visit` für jede Note auf, die zwischen `from` und `to` zu sehen ist, am Blockende gekürzt. `every` größer 1
 * lässt Noten aus, wenn sie ohnehin aufeinander lägen. Die Tonhöhe ist noch nicht transponiert.
 */
export function visibleNotes(
  part: Part, pattern: Pattern, from: number, to: number, every: number,
  visit: (start: number, end: number, pitch: number) => void,
): void {
  const { ticks, durations, pitches, longest } = noteIndex(pattern)
  const { length } = pattern
  const partEnd = part.tick_start + part.length
  const low = Math.max(from, part.tick_start)
  const high = Math.min(to, partEnd)
  if (ticks.length === 0 || length < 1 || high <= low) return
  const base = part.tick_start - (part.offset % length)
  const back = Math.min(longest, MAX_BACK * length)
  for (let k = Math.max(0, Math.floor((low - back - base) / length)); ; k++) {
    const start = base + k * length
    if (start >= high) return
    let i = lowerBound(ticks, Math.max(low - back, part.tick_start) - start)
    i += (every - (i % every)) % every
    for (; i < ticks.length && ticks[i] < length; i += every) {
      const at = start + ticks[i]
      if (at >= high) break
      const end = Math.min(at + durations[i], partEnd)
      if (end > low) visit(at, end, pitches[i])
    }
  }
}
