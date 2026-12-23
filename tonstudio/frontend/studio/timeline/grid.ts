// Taktstriche, Zwischenlinien und Einrasten je Zoomstufe. Ein Taktwechsel beginnt immer einen neuen Takt, wie in
// core/meter.ts. Reine Funktionen.
import { PPQ } from "../../core/time"
import type { SignaturePoint } from "../../types"

/** Abschnitt mit gleicher Taktart */
export interface BarStretch {
  start: number
  end: number
  /** Nummer des ersten Takts, ab 1 */
  bar: number
  num: number
  den: number
  /** Ticks je Zählzeit und je Takt */
  beat: number
  length: number
}

export interface GridLine {
  tick: number
  kind: "bar" | "beat" | "sub"
  /** Taktnummer, wo Platz dafür ist */
  label?: number
  /** Neue Taktart ab hier */
  signature?: string
}

const SUB = PPQ / 4
const MIN_LINE_PX = 9
const MIN_LABEL_PX = 48
const EPS = 1e-6

/** Rechnet die Taktkarte einmal vor. */
export function barStretches(map: readonly SignaturePoint[]): BarStretch[] {
  const out: BarStretch[] = []
  const points = map.length > 0 ? map : [{ tick: 0, num: 4, den: 4 }]
  points.forEach(({ tick, num, den }, i) => {
    const start = i === 0 ? 0 : tick
    const end = points[i + 1]?.tick ?? Infinity
    if (end <= start) return
    const last = out[out.length - 1]
    const beat = (PPQ * 4) / den
    out.push({
      start, end, num, den, beat, length: beat * num,
      bar: last ? last.bar + Math.ceil((last.end - last.start) / last.length - EPS) : 1,
    })
  })
  return out
}

function indexAt(bars: readonly BarStretch[], tick: number): number {
  let low = 0
  let high = bars.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (bars[mid].start <= tick) low = mid
    else high = mid - 1
  }
  return low
}

/** Takt und Zählzeit einer Stelle, beide ab 1 */
export function barBeat(bars: readonly BarStretch[], tick: number): { bar: number; beat: number } {
  const s = bars[indexAt(bars, tick + EPS)]
  const beats = Math.floor((Math.max(0, tick - s.start) + EPS) / s.beat)
  return { bar: s.bar + Math.floor(beats / s.num), beat: (beats % s.num) + 1 }
}

/** Nächster Taktstrich ab `tick`. Liegt `tick` auf einem, bleibt er. */
export function barEnd(bars: readonly BarStretch[], tick: number): number {
  const s = bars[indexAt(bars, tick)]
  return Math.min(s.end, s.start + Math.ceil((tick - s.start) / s.length - EPS) * s.length)
}

/** Kleinste Zweierpotenz an Takten, die mindestens `px` breit ist */
function stride(barPx: number, px: number): number {
  let n = 1
  while (n * barPx < px && n < 2 ** 30) n *= 2
  return n
}

/** Feinster Abstand, der bei diesem Zoom noch Linien bekommt (in Ticks). */
function stepOf(s: BarStretch, scale: number): number {
  if (SUB < s.beat && SUB * scale >= MIN_LINE_PX) return SUB
  return s.beat * scale >= MIN_LINE_PX ? s.beat : s.length
}

/** Linien von `from` bis `to`. Wird es eng, fehlen erst die Sechzehntel, dann die Zählzeiten, dann einzelne Takte. */
export function gridLines(bars: readonly BarStretch[], from: number, to: number, scale: number): GridLine[] {
  const out: GridLine[] = []
  let lastBar = -Infinity
  let lastLabel = -Infinity
  // Eine Beschriftung früher anfangen: Sie ragt von links in den Ausschnitt.
  const begin = Math.max(0, from - MIN_LABEL_PX / scale)
  for (let i = indexAt(bars, begin); i < bars.length && bars[i].start <= to; i++) {
    const s = bars[i]
    const step = stepOf(s, scale)
    const each = step === s.length ? stride(s.length * scale, MIN_LINE_PX) : 1
    const labelled = stride(s.length * scale, MIN_LABEL_PX)
    const end = Math.min(s.end, to + EPS)
    const add = (tick: number, bar: number, first: boolean) => {
      // Dicht folgende Taktwechsel: nicht übereinander zeichnen
      if ((tick - lastBar) * scale < MIN_LINE_PX / 2) return
      lastBar = tick
      const line: GridLine = { tick, kind: "bar" }
      if ((first || (bar - 1) % labelled === 0) && (tick - lastLabel) * scale >= MIN_LABEL_PX * 0.75) {
        line.label = bar
        lastLabel = tick
        if (first) line.signature = `${s.num}/${s.den}`
      }
      out.push(line)
    }
    if (step === s.length) {
      if (s.start >= begin) add(s.start, s.bar, true)
      // Die Auswahl hängt an der Taktnummer, nicht am Ausschnitt: Beim Rollen springt keine Linie.
      let bar = s.bar + Math.max(0, Math.ceil((begin - s.start) / s.length))
      bar += (each - ((bar - 1) % each)) % each
      for (; ; bar += each) {
        const tick = s.start + (bar - s.bar) * s.length
        if (tick >= end) break
        if (bar > s.bar) add(tick, bar, false)
      }
      continue
    }
    const perBar = s.length / step
    for (let k = Math.max(0, Math.ceil((begin - s.start) / step)); ; k++) {
      const tick = s.start + k * step
      if (tick >= end) break
      if (k % perBar === 0) add(tick, s.bar + k / perBar, k === 0)
      else out.push({ tick, kind: k % (s.beat / step) === 0 ? "beat" : "sub" })
    }
  }
  return out
}

/** Raster zum Einrasten. `auto` nimmt die feinsten Linien, die gerade zu sehen sind. */
export const SNAP_MODES = ["auto", "bar", "beat", "half", "quarter", "eighth", "third", "off"] as const
export type SnapMode = (typeof SNAP_MODES)[number]
const PER_BEAT = { beat: 1, half: 2, quarter: 4, eighth: 8, third: 3 }

/** Abstand der Rasterpunkte an dieser Stelle in Ticks */
export function snapStep(bars: readonly BarStretch[], tick: number, scale: number, mode: SnapMode): number {
  const s = bars[indexAt(bars, tick)]
  if (mode === "off") return 1
  if (mode === "auto") return stepOf(s, scale)
  return mode === "bar" ? s.length : s.beat / PER_BEAT[mode]
}

/** Rasterfeld, in dem eine Stelle liegt. Ein Taktwechsel ist immer eine Grenze, auch wenn er den Takt davor abschneidet. */
export function snapCell(bars: readonly BarStretch[], tick: number, scale: number, mode: SnapMode): { from: number; to: number } {
  const s = bars[indexAt(bars, tick)]
  const step = snapStep(bars, tick, scale, mode)
  const from = s.start + Math.floor((tick - s.start) / step + EPS) * step
  return { from, to: Math.min(s.end, from + step) }
}

/** Nächstgelegener Rasterpunkt */
export function snapTick(bars: readonly BarStretch[], tick: number, scale: number, mode: SnapMode = "auto"): number {
  if (mode === "off") return tick
  const { from, to } = snapCell(bars, tick, scale, mode)
  return tick - from < to - tick ? from : to
}

/** Eine Rasterlinie weiter oder zurück, mit `whole` ein ganzer Takt */
export function stepTick(bars: readonly BarStretch[], tick: number, scale: number, direction: 1 | -1, whole = false): number {
  const s = bars[indexAt(bars, direction > 0 ? tick + EPS : Math.max(0, tick - EPS))]
  const step = whole ? s.length : stepOf(s, scale)
  const at = (tick - s.start) / step
  if (direction > 0) return Math.min(s.end, s.start + (Math.floor(at + EPS) + 1) * step)
  return Math.max(0, s.start + (Math.ceil(at - EPS) - 1) * step)
}
