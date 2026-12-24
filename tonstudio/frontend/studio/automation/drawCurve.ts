// Zeichnet eine Automations-Kurve unter der Zeitachse: Abschnitte, Taktlinien, Reglerstellung, Kurve und Punkte. Gezeichnet
// wird nur, was im Ausschnitt liegt.
import { indexAt } from "../../edit/automationLine"
import type { AutomationParam, AutomationPoint } from "../../edit/automationModel"
import type { Section } from "../../types"
import { FONT, label, SECTION_COLORS, SOFT, TEXT } from "../timeline/draw"
import { gridLines } from "../timeline/grid"
import type { Palette } from "../timeline/palette"
import type { Scene } from "../timeline/scene"
import { tickToX, xToTick, type View } from "../timeline/view"
import { shareOf } from "./paramModel"

/** Rand oben und unten, damit Punkte am Anschlag ganz zu sehen sind */
export const PAD = 9
const DOT = 4
const MARK = "#ffffff"
/** Näher beieinander sind Punkte nur noch eine Linie. */
const MIN_DOT_PX = 3

export interface CurvePicture {
  scene: Scene
  view: View
  height: number
  colors: Palette
  /** Farbe des Kanalzugs */
  color: string
  param: AutomationParam
  points: readonly AutomationPoint[]
  /** Aus: Es gilt der Regler, die Kurve steht blass da. */
  on: boolean
  knob: number
  marks: readonly number[]
  chosen: ReadonlySet<number>
  /** Auswahlrahmen in Pixeln */
  frame: { x: number; y: number; width: number; height: number } | null
  /** Stelle und Wert am Zeiger oder am gezogenen Punkt */
  note: { x: number; y: number; text: string } | null
  kindName(kind: Section["kind"]): string
}

export const shareToY = (share: number, height: number): number => PAD + (1 - share) * (height - 2 * PAD)
export const yToShare = (y: number, height: number): number => 1 - Math.min(1, Math.max(0, (y - PAD) / Math.max(1, height - 2 * PAD)))

export function drawCurve(ctx: CanvasRenderingContext2D, picture: CurvePicture): void {
  const { scene, view, height, colors, param, points, on, knob, frame, note } = picture
  const { width } = view
  const [from, to] = [xToTick(view, 0), xToTick(view, width)]
  const yOf = (value: number) => shareToY(shareOf(param, value), height)
  ctx.globalAlpha = 1
  ctx.setLineDash([])
  ctx.fillStyle = colors.deep
  ctx.fillRect(0, 0, width, height)
  ctx.font = FONT
  ctx.textBaseline = "middle"
  for (const s of scene.sections) {
    if (s.tick_start >= to || s.tick_end <= from) continue
    const [left, right] = [Math.max(-2, tickToX(view, s.tick_start)), Math.min(width + 2, tickToX(view, s.tick_end))]
    ctx.fillStyle = SECTION_COLORS[s.kind] ?? SOFT
    ctx.globalAlpha = 0.09
    ctx.fillRect(left, 0, right - left, height)
    ctx.globalAlpha = 0.6
    ctx.fillRect(left, 0, 1, height)
    ctx.fillStyle = SOFT
    label(ctx, s.name || picture.kindName(s.kind), left, right, 9)
  }
  for (const { tick, kind, label: bar } of gridLines(scene.bars, from, to, view.scale)) {
    ctx.fillStyle = kind === "bar" ? colors.strong : colors.edge
    ctx.globalAlpha = kind === "sub" ? 0.4 : 0.8
    ctx.fillRect(Math.round(tickToX(view, tick)), 0, 1, height)
    if (bar === undefined) continue
    ctx.fillStyle = SOFT
    ctx.fillText(String(bar), Math.round(tickToX(view, tick)) + 4, height - 7)
  }
  ctx.fillStyle = colors.edge
  ctx.globalAlpha = 0.8
  for (const value of picture.marks) ctx.fillRect(0, Math.round(yOf(value)), width, 1)
  if (points.length === 0 || !on) {
    ctx.fillStyle = TEXT
    ctx.globalAlpha = 0.75
    const y = Math.round(yOf(knob)) - 0.5
    for (let x = 0; x < width; x += 10) ctx.fillRect(x, y, 6, 1.5)
  }
  if (points.length > 0) drawLine(ctx, picture, yOf, Math.max(0, indexAt(points, from)), to)
  if (frame) {
    ctx.globalAlpha = 0.15
    ctx.fillStyle = "#69d7ff"
    ctx.fillRect(frame.x, frame.y, frame.width, frame.height)
    ctx.globalAlpha = 1
    ctx.strokeStyle = "#69d7ff"
    ctx.lineWidth = 1
    ctx.strokeRect(frame.x + 0.5, frame.y + 0.5, frame.width, frame.height)
  }
  if (note) {
    const wide = ctx.measureText(note.text).width + 10
    const x = Math.max(2, Math.min(width - wide - 2, note.x + 12))
    const y = note.y > 30 ? note.y - 26 : note.y + 12
    ctx.globalAlpha = 0.92
    ctx.fillStyle = colors.head
    ctx.fillRect(x, y, wide, 18)
    ctx.globalAlpha = 1
    ctx.fillStyle = TEXT
    ctx.fillText(note.text, x + 5, y + 9)
  }
  ctx.globalAlpha = 1
}

function drawLine(ctx: CanvasRenderingContext2D, { view, height, color, points, on, chosen }: CurvePicture, yOf: (value: number) => number, first: number, to: number): void {
  let last = first
  while (last < points.length - 1 && points[last].tick < to) last++
  ctx.beginPath()
  // Vor dem ersten Punkt gilt sein Wert, nach dem letzten der letzte.
  ctx.moveTo(Math.min(-2, tickToX(view, points[first].tick)), yOf(points[first].value))
  for (let i = first; i <= last; i++) {
    const [x, y] = [tickToX(view, points[i].tick), yOf(points[i].value)]
    if (i > first && points[i - 1].hold) ctx.lineTo(x, yOf(points[i - 1].value))
    ctx.lineTo(x, y)
  }
  ctx.lineTo(Math.max(view.width + 2, tickToX(view, points[last].tick)), yOf(points[last].value))
  ctx.globalAlpha = on ? 1 : 0.35
  ctx.strokeStyle = color
  ctx.lineWidth = 2
  ctx.stroke()
  // Fläche darunter, damit man Laut und Leise auf einen Blick sieht
  ctx.lineTo(view.width + 2, height)
  ctx.lineTo(-2, height)
  ctx.globalAlpha = on ? 0.12 : 0.05
  ctx.fillStyle = color
  ctx.fill()
  let shown = -Infinity
  for (let i = first; i <= last; i++) {
    const { tick, value, hold } = points[i]
    const x = tickToX(view, tick)
    const marked = chosen.has(tick)
    if (x < -DOT || (!marked && x - shown < MIN_DOT_PX)) continue
    shown = x
    ctx.beginPath()
    // Eckig hält, rund läuft weiter
    if (hold) ctx.rect(x - DOT, yOf(value) - DOT, 2 * DOT, 2 * DOT)
    else ctx.arc(x, yOf(value), DOT, 0, 2 * Math.PI)
    ctx.globalAlpha = on || marked ? 1 : 0.5
    ctx.fillStyle = marked ? MARK : color
    ctx.fill()
    if (!marked) continue
    ctx.strokeStyle = MARK
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.arc(x, yOf(value), DOT + 4, 0, 2 * Math.PI)
    ctx.stroke()
  }
}
