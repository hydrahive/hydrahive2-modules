// Zeichnet eine Leiste unter den Noten: Anschlag als Striche, Regler als Treppe, Pedal als Balken.
import { highestValue, isSwitch, standardValue } from "../../../edit/lanes"
import type { NoteSet } from "../../../edit/noteList"
import type { Note, Pattern } from "../../../types"
import { gridLines } from "../../timeline/grid"
import type { Palette } from "../../timeline/palette"
import { tickToX, xToTick, type View } from "../../timeline/view"
import { KEYS_WIDTH } from "../drawRoll"
import { notesBetween, type Roll } from "../roll"
import { laneOf, laneSteps, PAD, type LaneId } from "./laneModel"

type Ctx = CanvasRenderingContext2D

export interface StripPicture {
  roll: Roll
  /** Mit der Vorschau, solange gezogen wird */
  pattern: Pattern
  view: View
  height: number
  colors: Palette
  id: LaneId
  chosen: NoteSet
  /** Reglerstand beim Eintritt in den Block */
  before: number
  pointer: { x: number; y: number; value: number } | null
}

const SOFT = "#9aa7bc"
const MARK = "#ffffff"
/** Bis zu so vielen Strichen bekommt jeder einen Kopf, darüber wäre es nur noch eine Fläche. */
const MAX_HEADS = 1500

export function drawStrip(ctx: Ctx, picture: StripPicture): void {
  const { roll, view, height, colors, id, pointer } = picture
  const { width } = view
  const lane = laneOf(id)
  const top = lane ? highestValue(lane) : 127
  const yOf = (value: number) => PAD + (1 - value / top) * (height - 2 * PAD)
  ctx.globalAlpha = 1
  ctx.font = "10px system-ui, sans-serif"
  ctx.textBaseline = "middle"
  ctx.save()
  ctx.beginPath()
  ctx.rect(KEYS_WIDTH, 0, width, height)
  ctx.clip()
  ctx.translate(KEYS_WIDTH, 0)
  ctx.fillStyle = colors.deep
  ctx.fillRect(0, 0, width, height)
  for (const { tick, kind } of gridLines(roll.bars, xToTick(view, 0), xToTick(view, width), view.scale)) {
    ctx.fillStyle = kind === "bar" ? colors.strong : colors.edge
    ctx.globalAlpha = kind === "sub" ? 0.45 : 0.9
    ctx.fillRect(Math.round(tickToX(view, tick)), 0, 1, height)
  }
  ctx.globalAlpha = 0.9
  ctx.fillStyle = colors.edge
  ctx.fillRect(0, Math.round(yOf(top / 2)), width, 1)
  if (lane) drawSteps(ctx, picture, yOf, isSwitch(lane), lane.type === "bend" ? standardValue(lane) : 0)
  else drawVelocities(ctx, picture, yOf)
  const end = tickToX(view, roll.pattern.length)
  if (end < width) {
    ctx.globalAlpha = 0.5
    ctx.fillStyle = "#000000"
    ctx.fillRect(Math.max(0, end), 0, width, height)
  }
  if (pointer && pointer.x >= 0) {
    ctx.globalAlpha = 0.35
    ctx.fillStyle = MARK
    ctx.fillRect(0, Math.round(yOf(pointer.value)), width, 1)
  }
  ctx.restore()

  ctx.globalAlpha = 1
  ctx.fillStyle = colors.head
  ctx.fillRect(0, 0, KEYS_WIDTH, height)
  ctx.fillStyle = colors.strong
  ctx.fillRect(KEYS_WIDTH - 1, 0, 1, height)
  ctx.textAlign = "right"
  const center = lane?.type === "bend" ? standardValue(lane) : 0
  const label = (value: number, y: number) => ctx.fillText(`${center > 0 && value > center ? "+" : ""}${value - center}`, KEYS_WIDTH - 5, y)
  ctx.fillStyle = SOFT
  if (pointer) {
    ctx.font = "bold 12px system-ui, sans-serif"
    ctx.fillStyle = "#e8eef8"
    label(pointer.value, height / 2)
  } else {
    label(top, PAD + 5)
    label(0, height - PAD - 5)
  }
  ctx.textAlign = "left"
}

/** Ein Strich je Note. Wo mehrere auf einem Pixel liegen, ist nur der höchste zu sehen und nur er wird gezeichnet. */
function drawVelocities(ctx: Ctx, { pattern, view, chosen, roll, height }: StripPicture, yOf: (value: number) => number): void {
  const from = xToTick(view, 0) - 4 / view.scale
  const notes = notesBetween(pattern, from, xToTick(view, view.width)).filter((n) => n[0] >= from)
  const columns = (list: Note[]) => {
    const highest = new Map<number, number>()
    for (const n of list) {
      const x = Math.round(tickToX(view, n[0]))
      if ((highest.get(x) ?? 0) < n[3]) highest.set(x, n[3])
    }
    for (const [x, value] of highest) ctx.fillRect(x, yOf(value), 2, height - yOf(value))
    if (list.length <= MAX_HEADS) for (const n of list) ctx.fillRect(Math.round(tickToX(view, n[0])) - 1, yOf(n[3]) - 1, 5, 3)
  }
  const marked = chosen.size > 0 ? notes.filter((n) => chosen.has(n)) : []
  ctx.fillStyle = roll.color
  ctx.globalAlpha = marked.length > 0 ? 0.4 : 0.9
  columns(marked.length > 0 ? notes.filter((n) => !chosen.has(n)) : notes)
  ctx.fillStyle = MARK
  ctx.globalAlpha = 1
  columns(marked)
}

/** Der Wert gilt, bis der nächste kommt. Vor dem ersten steht blass, was der Song vorher eingestellt hat. */
function drawSteps(ctx: Ctx, { pattern, view, id, roll, before }: StripPicture, yOf: (value: number) => number, pedal: boolean, base: number): void {
  const steps = laneSteps(pattern, id)
  const right = Math.min(view.width, tickToX(view, pattern.length))
  ctx.fillStyle = roll.color
  const piece = (x: number, until: number, value: number, own: boolean) => {
    const [a, b] = [Math.max(0, x), Math.min(right, until)]
    if (b <= a) return
    if (pedal) {
      ctx.globalAlpha = own ? 0.75 : 0.3
      if (value >= 64) ctx.fillRect(a, yOf(127), Math.max(1, b - a - 1), yOf(0) - yOf(127))
      else ctx.fillRect(a, yOf(0) - 1, b - a, 2)
      return
    }
    const y = yOf(value)
    const zero = yOf(base)
    ctx.globalAlpha = own ? 0.3 : 0.12
    ctx.fillRect(a, Math.min(y, zero), b - a, Math.abs(zero - y))
    ctx.globalAlpha = own ? 1 : 0.45
    ctx.fillRect(a, y - 1, Math.max(1, b - a), 2)
  }
  piece(0, steps.length > 0 ? tickToX(view, steps[0].tick) : right, before, false)
  let x = steps.length > 0 ? tickToX(view, steps[0].tick) : 0
  for (let i = 0; i < steps.length; i++) {
    const next = i + 1 < steps.length ? tickToX(view, steps[i + 1].tick) : Infinity
    // Liegen mehrere auf einem Pixel, zählt der letzte.
    if (next - x < 0.5) continue
    if (next >= 0) {
      piece(x, next, steps[i].value, true)
      if (!pedal && x >= 0 && next - x >= 5) ctx.fillRect(x - 1, yOf(steps[i].value) - 2, 4, 4)
    }
    x = next
    if (x > view.width) break
  }
}
