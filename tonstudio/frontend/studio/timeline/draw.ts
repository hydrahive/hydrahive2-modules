// Zeichnet Taktlineal, Abschnitte und Blöcke. Gezeichnet wird nur, was im Ausschnitt liegt. Namen sind Fremdtext, auf dem
// Canvas bleiben sie reiner Text.
import type { Loop } from "../../engine/timeline"
import type { Section } from "../../types"
import { tempoOf } from "../../edit/clipTime"
import { gridLines } from "./grid"
import { drawClip, type ClipLook } from "./drawClip"
import type { Area } from "./hit"
import { HEAD_HEIGHT, ROW_HEIGHT, ROW_PITCH, RULER_HEIGHT, SECTION_HEIGHT } from "./layout"
import { noteIndex, repeatTicks, visibleNotes } from "./notes"
import type { Palette } from "./palette"
import { visibleBlocks, type Block, type Lane, type Scene } from "./scene"
import { tickToX, xToTick, type View } from "./view"

type Ctx = CanvasRenderingContext2D

export interface Picture {
  scene: Scene
  view: View
  loop: Loop | null
  colors: Palette
  /** Ausgewählte Blöcke */
  selected: ReadonlySet<string>
  /** Auswahlrahmen */
  area: Area | null
  /** Beschriftung für Abschnitte ohne Namen */
  kindName: (kind: Section["kind"]) => string
  /** Wellenformen der Audio-Clips */
  look: ClipLook
}

export const FONT = "11px system-ui, sans-serif"
export const TEXT = "#e8eef8"
export const SOFT = "#9aa7bc"
const LOOP = "#69d7ff"
const MARK = "#ffffff"
export const SECTION_COLORS: Record<Section["kind"], string> = {
  intro: "#60a5fa", verse: "#34d399", prechorus: "#fbbf24", chorus: "#f472b6",
  bridge: "#a78bfa", solo: "#fb923c", outro: "#60a5fa", other: "#9aa7bc",
}
/** Deckkraft stummer Spuren und Blöcke */
const QUIET = 0.35
/** Namenszeile im Block */
const NAME_HEIGHT = 15
/** Mindestens eine Oktave, sonst springen zwei Nachbartöne über die ganze Höhe */
const MIN_SPAN = 12
/** Mehr Noten je Pixel sind nicht mehr zu unterscheiden */
const NOTES_PER_PX = 3
const MIN_REPEAT_PX = 8
/** Zeichen für Geister-Kopien vor dem Namen: zwei versetzte Kästchen */
const SHARED_PX = 13
/** Übersicht einer Gruppe: Rand oben und unten, größte Höhe eines Streifens */
const OVERVIEW_PAD = 5
const OVERVIEW_MAX = 12

/** Text ab dem sichtbaren Rand, gekürzt auf den Platz */
export function label(ctx: Ctx, text: string, left: number, right: number, y: number): void {
  const x = Math.max(left, 0) + 5
  const room = right - x - 4
  if (room < 12) return
  const fits = Math.ceil(room / 5)
  ctx.fillText(text.length > fits ? `${text.slice(0, Math.max(1, fits - 1))}…` : text, x, y, room)
}

export function drawHead(ctx: Ctx, { scene, view, loop, colors, kindName }: Picture): void {
  const { width } = view
  const from = xToTick(view, 0)
  const to = xToTick(view, width)
  ctx.globalAlpha = 1
  ctx.fillStyle = colors.head
  ctx.fillRect(0, 0, width, HEAD_HEIGHT)
  if (loop) {
    const left = Math.max(-2, tickToX(view, loop.from))
    const right = Math.min(width + 2, tickToX(view, loop.to))
    if (right > left) {
      ctx.fillStyle = LOOP
      ctx.globalAlpha = 0.3
      ctx.fillRect(left, 0, right - left, RULER_HEIGHT)
      ctx.globalAlpha = 1
      ctx.fillRect(left, 0, 2, RULER_HEIGHT)
      ctx.fillRect(right - 2, 0, 2, RULER_HEIGHT)
    }
  }
  ctx.font = FONT
  ctx.textBaseline = "middle"
  for (const line of gridLines(scene.bars, from, to, view.scale)) {
    const x = Math.round(tickToX(view, line.tick))
    const tall = line.kind === "bar" ? (line.label === undefined ? 10 : RULER_HEIGHT) : line.kind === "beat" ? 6 : 3
    ctx.fillStyle = colors.strong
    ctx.fillRect(x, RULER_HEIGHT - tall, 1, tall)
    if (line.label === undefined) continue
    const number = String(line.label)
    ctx.fillStyle = TEXT
    ctx.fillText(number, x + 4, 9)
    if (line.signature) {
      ctx.fillStyle = SOFT
      ctx.fillText(line.signature, x + 9 + number.length * 7, 9)
    }
  }
  ctx.fillStyle = colors.deep
  ctx.fillRect(0, RULER_HEIGHT, width, SECTION_HEIGHT)
  for (const s of scene.sections) {
    if (s.tick_start >= to || s.tick_end <= from) continue
    const left = Math.max(-2, tickToX(view, s.tick_start))
    const right = Math.min(width + 2, tickToX(view, s.tick_end))
    ctx.fillStyle = SECTION_COLORS[s.kind] ?? SOFT
    ctx.globalAlpha = 0.28
    ctx.fillRect(left, RULER_HEIGHT + 1, Math.max(1, right - left - 1), SECTION_HEIGHT - 2)
    ctx.globalAlpha = 1
    ctx.fillRect(left, RULER_HEIGHT + 1, 2, SECTION_HEIGHT - 2)
    ctx.fillStyle = TEXT
    label(ctx, s.name || kindName(s.kind), left, right, RULER_HEIGHT + SECTION_HEIGHT / 2)
  }
}

export function drawNotes(ctx: Ctx, view: View, lane: Lane, block: Block, y: number, from: number, to: number): void {
  if (!block.notes) return
  const { part, pattern } = block.notes
  const count = noteIndex(pattern).ticks.length
  if (count === 0) return
  const top = y + NAME_HEIGHT + 2
  const room = ROW_HEIGHT - NAME_HEIGHT - 5
  const patternPx = pattern.length * view.scale
  if (patternPx < 2) {
    // Durchläufe schmaler als zwei Pixel ergäben nur noch eine Fläche
    const left = Math.max(0, tickToX(view, block.start))
    ctx.fillRect(left, top + room / 4, Math.min(view.width, tickToX(view, block.end)) - left, room / 2)
    return
  }
  const span = Math.max(MIN_SPAN, lane.high - lane.low)
  const middle = (lane.high + lane.low) / 2
  const tall = Math.min(5, Math.max(2, room / (span + 1)))
  const every = Math.max(1, Math.ceil(count / patternPx / NOTES_PER_PX))
  visibleNotes(part, pattern, from, to, every, (start, end, pitch) => {
    // Beim Transponieren aus dem Tonumfang geschoben: klingt nicht, also auch kein Strich
    if (pitch + lane.transpose < 0 || pitch + lane.transpose > 127) return
    const x = Math.max(-1, tickToX(view, start))
    const right = Math.min(view.width + 1, tickToX(view, end))
    ctx.fillRect(x, top + (0.5 - (pitch - middle) / span) * (room - tall), Math.max(1, right - x - 0.5), tall)
  })
}

function drawBlock(ctx: Ctx, { view, scene, look }: Pick<Picture, "view" | "scene" | "look">, lane: Lane, block: Block, y: number, from: number, to: number, marked: boolean): void {
  const left = Math.max(-4, tickToX(view, block.start))
  const right = Math.min(view.width + 4, tickToX(view, block.end))
  const wide = Math.max(1, right - left - 1)
  const strength = lane.quiet || block.mute ? QUIET : 1
  ctx.fillStyle = lane.color
  ctx.globalAlpha = 0.18 * strength
  ctx.fillRect(left, y, wide, ROW_HEIGHT)
  ctx.globalAlpha = 0.4 * strength
  ctx.fillRect(left, y, wide, NAME_HEIGHT)
  ctx.fillRect(left, y, 1, ROW_HEIGHT)
  ctx.fillRect(left + wide - 1, y, 1, ROW_HEIGHT)
  if (block.notes && block.notes.pattern.length * view.scale >= MIN_REPEAT_PX) {
    for (const tick of repeatTicks(block.notes.part, block.notes.pattern.length, from, to)) {
      ctx.fillRect(Math.round(tickToX(view, tick)), y, 1, ROW_HEIGHT)
    }
  }
  ctx.globalAlpha = strength
  drawNotes(ctx, view, lane, block, y, from, to)
  if (block.clip) drawClip(ctx, view, scene.clock, block, look, { top: y + NAME_HEIGHT + 1, height: ROW_HEIGHT - NAME_HEIGHT - 3, row: y }, lane.color, TEXT)
  const sign = block.shared && right - Math.max(0, left) > 2 * SHARED_PX ? SHARED_PX : 0
  if (sign > 0) {
    const x = Math.max(left, 0) + 5.5
    ctx.strokeStyle = TEXT
    ctx.lineWidth = 1
    ctx.strokeRect(x, y + 3.5, 6, 6)
    ctx.strokeRect(x + 3, y + 6.5, 6, 6)
  }
  const tempo = block.clip && tempoOf(block.clip.clip) !== 1 ? look.tempo(tempoOf(block.clip.clip)) : ""
  const name = [tempo, block.name].filter(Boolean).join(" · ")
  if (name) {
    ctx.fillStyle = TEXT
    label(ctx, name, Math.max(left, 0) + (block.clip ? 6 : sign), right - (block.clip ? 6 : 0), y + NAME_HEIGHT / 2 + 0.5)
  }
  if (marked) {
    ctx.globalAlpha = 0.14
    ctx.fillStyle = MARK
    ctx.fillRect(left, y, wide, ROW_HEIGHT)
    ctx.globalAlpha = 1
    ctx.strokeStyle = MARK
    ctx.lineWidth = 2
    ctx.strokeRect(left + 1, y + 1, Math.max(1, wide - 2), ROW_HEIGHT - 2)
  }
}

/** Kopfzeile einer Gruppe: je Spur ein schmaler Streifen mit ihren Blöcken, in der Reihenfolge der Liste */
function drawOverview(ctx: Ctx, view: View, members: readonly Lane[], y: number, from: number, to: number, selected: ReadonlySet<string>): void {
  const pitch = (ROW_HEIGHT - 2 * OVERVIEW_PAD) / members.length
  const tall = Math.max(1, Math.min(OVERVIEW_MAX, pitch - (pitch > 3 ? 1 : 0)))
  members.forEach((lane, i) => {
    for (const block of visibleBlocks(lane, from, to)) {
      const left = Math.max(-1, tickToX(view, block.start))
      const right = Math.min(view.width + 1, tickToX(view, block.end))
      ctx.fillStyle = selected.has(block.id) ? MARK : lane.color
      ctx.globalAlpha = lane.quiet || block.mute ? 0.7 * QUIET : 0.7
      ctx.fillRect(left, y + OVERVIEW_PAD + i * pitch + (pitch - tall) / 2, Math.max(1, right - left - 1), tall)
    }
  })
}

/** Zeichnet Blöcke auf das, was schon da ist. `only`: nur diese */
export function drawBlocks(
  ctx: Ctx, picture: Pick<Picture, "scene" | "view" | "selected" | "look">, top: number, height: number, only?: ReadonlySet<string>,
): void {
  const { scene, view, selected } = picture
  const from = xToTick(view, 0)
  const to = xToTick(view, view.width)
  const first = Math.max(0, Math.floor(top / ROW_PITCH))
  ctx.font = FONT
  ctx.textBaseline = "middle"
  scene.lanes.slice(first, Math.ceil((top + height) / ROW_PITCH)).forEach((lane, i) => {
    if (lane.members && !only) drawOverview(ctx, view, lane.members, (first + i) * ROW_PITCH - top, from, to, selected)
    for (const block of visibleBlocks(lane, from, to)) {
      if (!only || only.has(block.id)) drawBlock(ctx, picture, lane, block, (first + i) * ROW_PITCH - top, from, to, selected.has(block.id))
    }
  })
  ctx.globalAlpha = 1
}

/** Zeichnet die Zeilen von `top` bis `top + height`. Das Canvas selbst liegt an der Stelle `top`. */
export function drawLanes(ctx: Ctx, { scene, view, loop, colors, selected, area, look }: Picture, top: number, height: number): void {
  const { width } = view
  const from = xToTick(view, 0)
  const to = xToTick(view, width)
  const first = Math.max(0, Math.floor(top / ROW_PITCH))
  const lanes = scene.lanes.slice(first, Math.ceil((top + height) / ROW_PITCH))
  const yOf = (i: number) => (first + i) * ROW_PITCH - top
  ctx.globalAlpha = 1
  ctx.clearRect(0, 0, width, height)
  lanes.forEach((lane, i) => {
    ctx.fillStyle = lane.members ? colors.head : colors.deep
    ctx.fillRect(0, yOf(i), width, ROW_HEIGHT)
  })
  for (const { tick, kind } of gridLines(scene.bars, from, to, view.scale)) {
    ctx.fillStyle = kind === "bar" ? colors.strong : colors.edge
    ctx.globalAlpha = kind === "bar" ? 0.7 : kind === "beat" ? 0.8 : 0.4
    ctx.fillRect(Math.round(tickToX(view, tick)), 0, 1, height)
  }
  drawBlocks(ctx, { scene, view, selected, look }, top, height)
  if (loop) {
    const left = Math.max(0, tickToX(view, loop.from))
    ctx.fillStyle = LOOP
    ctx.globalAlpha = 0.07
    ctx.fillRect(left, 0, Math.max(0, Math.min(width, tickToX(view, loop.to)) - left), height)
  }
  if (area) {
    const box = [tickToX(view, area.from), area.top - top, (area.to - area.from) * view.scale, area.bottom - area.top] as const
    ctx.fillStyle = LOOP
    ctx.globalAlpha = 0.15
    ctx.fillRect(...box)
    ctx.globalAlpha = 1
    ctx.strokeStyle = LOOP
    ctx.lineWidth = 1
    ctx.strokeRect(...box)
  }
  ctx.globalAlpha = 1
}
