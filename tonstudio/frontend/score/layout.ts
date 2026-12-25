// Verbindet Songstellen mit Stellen auf dem Papier: für den Strich beim Mitlaufen und den Sprung nach einem Klick. Die Maße liest
// studio/score/osmd.ts aus der Bibliothek, hier wird nur gerechnet. Alles in Pixeln ab der linken oberen Ecke des Blatts. Reine Funktionen.
import { barIndex, toSheet, type ScoreBar } from "./bars"
import type { StaffBox } from "./staves"

/** Anschlag oder Pause: `at` in Ticks ab Taktanfang auf dem Blatt, `x` die Mitte des Notenkopfs */
export interface Stop {
  at: number
  x: number
}
export interface BarBox {
  /** Platz in `lines` */
  line: number
  left: number
  right: number
  /** Nach `at` geordnet, der erste steht bei 0 */
  stops: Stop[]
}
/** Eine Zeile über alle Systeme: von der obersten bis zur untersten Notenlinie */
export interface SheetLine {
  top: number
  bottom: number
  /** Lage jedes Systems, von oben */
  staves?: StaffBox[]
}
export interface PageLayout {
  lines: SheetLine[]
  /** Ein Eintrag je Takt des Blatts */
  bars: BarBox[]
}

/** Ordnet, was aus der Bibliothek kommt: je Stelle ein Anschlag, nie rückwärts, der erste am Taktanfang (`start`: x ohne eigenen Anschlag). */
export function tidyStops(found: readonly Stop[], start: number, right: number): Stop[] {
  const left = new Map<number, number>()
  for (const { at, x } of found) left.set(at, Math.min(left.get(at) ?? Infinity, x))
  if (!left.has(0)) left.set(0, Math.min(start, ...left.values()))
  let last = -Infinity
  return [...left].sort(([a], [b]) => a - b).map(([at, x]) => ({ at, x: (last = Math.min(right, Math.max(last, x))) }))
}

/** Die Anschläge und der Taktstrich am Ende. Was nicht mehr in den Takt passt, zählt nicht. */
const points = ({ stops, right }: BarBox, { length }: ScoreBar): Stop[] => [...stops.filter((s) => s.at < length), { at: length, x: right }]

/** Songstelle → Zeile und x, zwischen zwei Anschlägen gleichmäßig. `from`: erster Takt des Blatts. `null`: Der Takt steht auf einem anderen. */
export function spotAt(layout: PageLayout, bars: readonly ScoreBar[], from: number, tick: number): { line: number; x: number } | null {
  const i = barIndex(bars, tick), box = layout.bars[i - from]
  if (!box) return null
  const at = toSheet(bars, tick) - bars[i].at, all = points(box, bars[i]), next = all.findIndex((p) => p.at > at)
  if (next <= 0) return { line: box.line, x: next === 0 ? all[0].x : box.right }
  const a = all[next - 1], b = all[next]
  return { line: box.line, x: a.x + ((b.x - a.x) * (at - a.at)) / (b.at - a.at) }
}

/** Zeile, die dieser Höhe am nächsten liegt */
export function lineAt({ lines }: PageLayout, y: number): number {
  const distance = ({ top, bottom }: SheetLine) => Math.max(top - y, y - bottom, 0)
  return lines.reduce((best, line, i) => (distance(line) < distance(lines[best]) ? i : best), 0)
}

/** Stelle auf dem Papier → Songstelle. Wer höchstens `near` Pixel neben einen Anschlag trifft, meint ihn. */
export function songAt(layout: PageLayout, bars: readonly ScoreBar[], from: number, x: number, y: number, near = 0): number | null {
  const line = lineAt(layout, y), mine = layout.bars.flatMap((box, k) => (box.line === line && bars[from + k] ? [{ box, bar: bars[from + k] }] : []))
  const hit = mine.find(({ box }) => x < box.right) ?? mine.at(-1)
  if (!hit) return null
  const { box, bar } = hit, all = points(box, bar), stops = all.slice(0, -1)
  const close = stops.reduce((best, s) => (Math.abs(s.x - x) < Math.abs(best.x - x) ? s : best))
  if (Math.abs(close.x - x) <= near || x <= stops[0].x) return Math.min(bar.end, bar.start + (x <= stops[0].x ? 0 : close.at))
  const next = all.findIndex((p) => p.x > x)
  if (next < 0) return Math.min(bar.end, bar.start + bar.length) - 1
  const a = all[next - 1], b = all[next]
  return Math.min(bar.end - 1, bar.start + a.at + ((b.at - a.at) * (x - a.x)) / (b.x - a.x))
}
