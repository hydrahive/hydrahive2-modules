// Zeichnet die Leisten für Akkorde, Tempo und Takt. Gezeichnet wird nur, was im Ausschnitt liegt.
import type { TempoPoint } from "../../types"
import { NO_CHORD } from "../../edit/arrange"
import { pointsOf, pointText, STRIPS, type Spot, type StripPoint, type StripPoints, type Words } from "../strips"
import { FONT, label, SOFT, TEXT } from "./draw"
import { STRIP_HEIGHT, STRIPS_HEIGHT, stripTop } from "./layout"
import type { Palette } from "./palette"
import { tickToX, xToTick, type View } from "./view"

type Ctx = CanvasRenderingContext2D

const CHORD = "#a78bfa"
const TEMPO = "#fbbf24"
const SIGNATURE = "#34d399"
const MARK = "#ffffff"
/** Platz über der Tempolinie für die Zahlen */
const TEMPO_TEXT = 13
const DOT = 3
/** Näher beieinander sind Punkte nicht zu unterscheiden */
const MIN_POINT_PX = 1

/** Index des letzten Eintrags bis `tick`, −1 davor */
export function lastUpTo(list: readonly { tick: number }[], tick: number): number {
  let low = -1
  let high = list.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (list[mid].tick <= tick) low = mid
    else high = mid - 1
  }
  return low
}

const ranges = new WeakMap<readonly TempoPoint[], [min: number, max: number]>()
function rangeOf(map: readonly TempoPoint[]): [min: number, max: number] {
  let range = ranges.get(map)
  if (!range) {
    range = map.reduce<[number, number]>(([a, b], { bpm }) => [Math.min(a, bpm), Math.max(b, bpm)], [Infinity, -Infinity])
    ranges.set(map, range)
  }
  return range
}

/** Höhe eines Tempos in der Leiste. Gibt es nur eines, liegt die Linie in der Mitte. */
export function tempoY(map: readonly TempoPoint[], bpm: number): number {
  const [min, max] = rangeOf(map)
  const [low, high] = [STRIP_HEIGHT.tempo - DOT - 2, TEMPO_TEXT + DOT + 1]
  return max > min ? low - ((bpm - min) / (max - min)) * (low - high) : (low + high) / 2
}

export function drawStrips(ctx: Ctx, points: StripPoints, view: View, colors: Palette, words: Words, selected: Spot | null): void {
  const { width } = view
  const from = xToTick(view, 0)
  const to = xToTick(view, width)
  ctx.globalAlpha = 1
  ctx.fillStyle = colors.deep
  ctx.fillRect(0, 0, width, STRIPS_HEIGHT)
  ctx.font = FONT
  ctx.textBaseline = "middle"
  for (const kind of STRIPS) {
    const top = stripTop(kind)
    const height = STRIP_HEIGHT[kind]
    const list = pointsOf(points, kind)
    ctx.fillStyle = colors.edge
    ctx.fillRect(0, top + height - 1, width, 1)
    const first = Math.max(0, lastUpTo(list, from))
    if (kind === "tempo") drawTempo(ctx, points.tempo_map, view, first, to, top)
    let shown = -Infinity
    for (let i = first; i < list.length && list[i].tick < to; i++) {
      const point = list[i]
      const left = tickToX(view, point.tick)
      const right = i + 1 < list.length ? tickToX(view, list[i + 1].tick) : Infinity
      const marked = selected?.kind === kind && selected.tick === point.tick
      if (!marked && left - shown < MIN_POINT_PX) continue
      shown = left
      drawPoint(ctx, point, { left, right: Math.min(right, width + 4), top, height, marked, text: pointText(point, words) })
    }
  }
}

interface Spotted {
  left: number
  right: number
  top: number
  height: number
  marked: boolean
  text: string
}

function drawPoint(ctx: Ctx, point: StripPoint, { left, right, top, height, marked, text }: Spotted): void {
  const wide = Math.max(1, right - Math.max(left, -4) - 1)
  if (!("bpm" in point)) {
    const none = "name" in point && point.name === NO_CHORD
    ctx.fillStyle = none ? SOFT : "name" in point ? CHORD : SIGNATURE
    ctx.globalAlpha = none ? 0.1 : 0.22
    ctx.fillRect(Math.max(left, -4), top + 1, wide, height - 3)
    ctx.globalAlpha = 1
    ctx.fillRect(left, top + 1, 2, height - 3)
    ctx.fillStyle = none ? SOFT : TEXT
    label(ctx, text, left, right, top + height / 2)
  } else {
    ctx.fillStyle = TEXT
    label(ctx, text, left - 3, right, top + TEMPO_TEXT / 2 + 1)
  }
  if (!marked) return
  ctx.strokeStyle = MARK
  ctx.lineWidth = 1.5
  ctx.strokeRect(left + 0.5, top + 1.5, Math.max(6, Math.min(wide, text.length * 7 + 8)), height - 4)
}

/** Sprünge als Stufe, Rampen als schräge Linie */
function drawTempo(ctx: Ctx, map: readonly TempoPoint[], view: View, first: number, to: number, top: number): void {
  const y = (bpm: number) => top + tempoY(map, bpm)
  const dots: [x: number, y: number][] = []
  ctx.beginPath()
  for (let i = first; i < map.length && map[i].tick < to; i++) {
    const { tick, bpm, ramp } = map[i]
    const next = map[i + 1]
    const [x, at] = [tickToX(view, tick), y(bpm)]
    if (i === first) ctx.moveTo(x, at)
    if (dots.length === 0 || x - dots[dots.length - 1][0] >= MIN_POINT_PX) dots.push([x, at])
    ctx.lineTo(next ? tickToX(view, next.tick) : view.width + 4, next && ramp ? y(next.bpm) : at)
    if (next && !ramp) ctx.lineTo(tickToX(view, next.tick), y(next.bpm))
  }
  ctx.strokeStyle = TEMPO
  ctx.lineWidth = 1.5
  ctx.stroke()
  ctx.fillStyle = TEMPO
  for (const [x, at] of dots) ctx.fillRect(x - DOT, at - DOT, 2 * DOT, 2 * DOT)
}
