// Zeichnet die Pianorolle: Lineal, Klaviatur, Raster und Noten. Gezeichnet wird nur, was im Ausschnitt liegt.
import type { NoteSet } from "../../edit/noteList"
import { inScale, type Scale } from "../../edit/scales"
import type { Note } from "../../types"
import { gridLines } from "../timeline/grid"
import type { Palette } from "../timeline/palette"
import { tickToX, xToTick, type View } from "../timeline/view"
import type { GhostLayer } from "./harmony/ghosts"
import { isBlack, notesBetween, pitchName, PITCHES, type Roll } from "./roll"
import type { NotePreview } from "./noteDrag"
import type { StepMark } from "./pianoController"
import type { NoteArea } from "./rollTool"

type Ctx = CanvasRenderingContext2D

export const KEYS_WIDTH = 56
export const RULER = 22

export interface RollPicture {
  roll: Roll
  view: View
  /** Höhe einer Taste und senkrechte Verschiebung */
  row: number
  top: number
  /** Höhe der Notenfläche */
  height: number
  colors: Palette
  chosen: NoteSet
  /** Treffer in der Vorschau einer Regel */
  marks: ReadonlySet<unknown>
  area: NoteArea | null
  draft: Note | null
  preview: NotePreview | null
  /** Schnittstelle der Schere */
  cut: { note: Note; tick: number } | null
  /** Tonhöhe unter dem Zeiger, −1 ohne */
  hover: number
  /** Zeilen außerhalb dieser Tonleiter sind dunkel, der Grundton ist getönt. */
  scale: Scale | null
  ghosts: readonly GhostLayer[]
  /** Schreibstelle der Schritt-Eingabe */
  write: StepMark | null
}

const FONT = "11px system-ui, sans-serif"
const TEXT = "#e8eef8"
const SOFT = "#9aa7bc"
const MARK = "#ffffff"
const FRAME = "#69d7ff"
const WRITE = "#fbbf24"
/** Helligkeitsstufen des Anschlags: So wechselt die Farbe je Bild nur achtmal. */
const LEVELS = 8
const MIN_NAME_ROW = 13
const MIN_NAME_PX = 34

export function drawRoll(ctx: Ctx, picture: RollPicture): void {
  const { roll, view, row, top, height, colors, area, scale, write } = picture
  const { width } = view
  const yOf = (pitch: number) => (PITCHES - 1 - pitch) * row - top
  const high = Math.min(PITCHES - 1, PITCHES - 1 - Math.floor(top / row))
  const low = Math.max(0, PITCHES - 1 - Math.floor((top + height) / row))
  const from = xToTick(view, 0)
  const to = xToTick(view, width)
  const lines = gridLines(roll.bars, from, to, view.scale)
  ctx.globalAlpha = 1
  ctx.font = FONT
  ctx.textBaseline = "middle"

  ctx.save()
  ctx.beginPath()
  ctx.rect(KEYS_WIDTH, RULER, width, height)
  ctx.clip()
  ctx.translate(KEYS_WIDTH, RULER)
  ctx.fillStyle = colors.deep
  ctx.fillRect(0, 0, width, height)
  for (let pitch = low; pitch <= high; pitch++) {
    const inside = scale !== null && inScale(scale, pitch)
    if (scale ? inside : !isBlack(pitch)) {
      const root = inside && (pitch - scale!.root) % 12 === 0
      ctx.fillStyle = root ? roll.color : colors.edge
      ctx.globalAlpha = root ? 0.16 : 0.35
      ctx.fillRect(0, yOf(pitch), width, row)
    } else if (scale) {
      ctx.fillStyle = "#000000"
      ctx.globalAlpha = 0.4
      ctx.fillRect(0, yOf(pitch), width, row)
    }
    ctx.globalAlpha = pitch % 12 === 0 ? 0.9 : 0.35
    ctx.fillStyle = pitch % 12 === 0 ? colors.strong : colors.edge
    ctx.fillRect(0, Math.round(yOf(pitch) + row) - 1, width, 1)
  }
  for (const { tick, kind } of lines) {
    ctx.fillStyle = kind === "bar" ? colors.strong : colors.edge
    ctx.globalAlpha = kind === "bar" ? 0.9 : kind === "beat" ? 0.9 : 0.45
    ctx.fillRect(Math.round(tickToX(view, tick)), 0, 1, height)
  }
  if (write && write.tick < roll.pattern.length) {
    ctx.globalAlpha = 0.18
    ctx.fillStyle = WRITE
    ctx.fillRect(tickToX(view, write.tick), 0, Math.min(write.length, roll.pattern.length - write.tick) * view.scale, height)
  }
  drawGhosts(ctx, picture, from, to, low, high, yOf)
  drawNotes(ctx, picture, visibleNotes(picture, from, to), low, high, yOf)
  if (write) {
    ctx.globalAlpha = 1
    ctx.fillStyle = WRITE
    ctx.fillRect(Math.round(tickToX(view, write.tick)) - 1, 0, 2, height)
  }
  if (picture.cut) {
    const { note, tick } = picture.cut
    ctx.globalAlpha = 1
    ctx.fillStyle = MARK
    ctx.fillRect(Math.round(tickToX(view, tick)) - 1, yOf(note[2]) - 2, 2, row + 3)
  }
  const end = tickToX(view, roll.pattern.length)
  if (end < width) {
    ctx.globalAlpha = 0.5
    ctx.fillStyle = "#000000"
    ctx.fillRect(Math.max(0, end), 0, width, height)
    ctx.globalAlpha = 0.8
    ctx.fillStyle = SOFT
    ctx.fillRect(Math.round(end), 0, 1, height)
  }
  if (area) {
    const box = [tickToX(view, area.from), yOf(area.high), (area.to - area.from) * view.scale, (area.high - area.low + 1) * row] as const
    ctx.fillStyle = FRAME
    ctx.globalAlpha = 0.15
    ctx.fillRect(...box)
    ctx.globalAlpha = 1
    ctx.strokeStyle = FRAME
    ctx.lineWidth = 1
    ctx.strokeRect(...box)
  }
  ctx.restore()
  drawKeys(ctx, picture, low, high, yOf)
  drawRuler(ctx, picture, lines)
}

/** Andere Spuren: flach und blass, damit sie sich von den eigenen Noten unterscheiden */
function drawGhosts(ctx: Ctx, { view, row, ghosts }: RollPicture, from: number, to: number, low: number, high: number, yOf: (pitch: number) => number): void {
  ctx.globalAlpha = 0.32
  const tall = Math.max(2, row * 0.5)
  for (const { color, notes } of ghosts) {
    ctx.fillStyle = color
    for (const [tick, length, pitch] of notes) {
      if (pitch < low || pitch > high || tick >= to || tick + length <= from) continue
      const left = Math.max(-2, tickToX(view, tick))
      ctx.fillRect(left, yOf(pitch) + (row - tall) / 2, Math.max(2, Math.min(view.width + 2, tickToX(view, tick + length)) - left - 0.5), tall)
    }
  }
}

/** Beim Ziehen stehen die neuen Noten anstelle der alten. Ohne Sortieren: Das kostete bei vielen Noten jedes Bild Zeit. */
function visibleNotes({ roll, preview }: RollPicture, from: number, to: number): Note[] {
  const notes = notesBetween(roll.pattern, from, to)
  if (!preview) return notes
  const out = preview.hidden.size > 0 ? notes.filter((n) => !preview.hidden.has(n)) : notes
  for (const n of preview.shown) if (n[0] < to && n[0] + n[1] > from) out.push(n)
  return out
}

function drawNotes(ctx: Ctx, { view, row, roll, chosen: before, marks, draft, preview }: RollPicture, notes: Note[], low: number, high: number, yOf: (pitch: number) => number): void {
  const tall = Math.max(2, row - 1)
  const chosen = preview && preview.shown.length > 0 ? new Set(preview.shown) : before
  const box = ([tick, length]: Note) => {
    const left = Math.max(-2, tickToX(view, tick))
    return [left, Math.max(2, Math.min(view.width + 2, tickToX(view, tick + length)) - left - 0.5)] as const
  }
  const levels = Array.from({ length: LEVELS }, (): Note[] => [])
  const marked: Note[] = []
  for (const n of notes) {
    if (n[2] < low || n[2] > high) continue
    if (chosen.has(n)) marked.push(n)
    levels[Math.min(LEVELS - 1, (n[3] * LEVELS) >> 7)].push(n)
  }
  ctx.fillStyle = roll.color
  levels.forEach((list, level) => {
    ctx.globalAlpha = 0.3 + (0.7 * (level + 1)) / LEVELS
    for (const n of list) {
      const [left, wide] = box(n)
      ctx.fillRect(left, yOf(n[2]), wide, tall)
    }
  })
  ctx.globalAlpha = 1
  if (draft) {
    const [left, wide] = box(draft)
    ctx.fillRect(left, yOf(draft[2]), wide, tall)
  }
  ctx.fillStyle = ctx.strokeStyle = MARK
  ctx.lineWidth = 1.5
  for (const n of draft ? [...marked, draft] : marked) {
    const [left, wide] = box(n)
    ctx.globalAlpha = 0.35
    ctx.fillRect(left, yOf(n[2]), wide, tall)
    ctx.globalAlpha = 1
    if (tall > 4 && wide > 4) ctx.strokeRect(left + 0.75, yOf(n[2]) + 0.75, wide - 1.5, tall - 1.5)
  }
  // Ein Streifen oben: Er bleibt auch auf gewählten und sehr kurzen Noten zu sehen.
  if (marks.size > 0) {
    ctx.fillStyle = WRITE
    for (const n of notes) if (marks.has(n) && n[2] >= low && n[2] <= high) { const [left, wide] = box(n); ctx.fillRect(left, yOf(n[2]), wide, Math.max(2, tall / 4)) }
  }
  if (row < MIN_NAME_ROW) return
  ctx.fillStyle = "#0d1420"
  for (const n of notes) {
    const [left, wide] = box(n)
    if (wide >= MIN_NAME_PX && n[2] >= low && n[2] <= high) ctx.fillText(pitchName(n[2]), Math.max(0, left) + 4, yOf(n[2]) + tall / 2 + 0.5)
  }
}

function drawKeys(ctx: Ctx, { row, height, hover, colors, write }: RollPicture, low: number, high: number, yOf: (pitch: number) => number): void {
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, RULER, KEYS_WIDTH, height)
  ctx.clip()
  ctx.translate(0, RULER)
  ctx.fillStyle = "#d5dce8"
  ctx.fillRect(0, 0, KEYS_WIDTH - 1, height)
  for (let pitch = low; pitch <= high; pitch++) {
    const y = yOf(pitch)
    const black = isBlack(pitch)
    if (black) {
      ctx.fillStyle = "#1a2130"
      ctx.fillRect(0, y, KEYS_WIDTH * 0.6, row)
    }
    const held = write?.keys.includes(pitch)
    if (pitch === hover || held) {
      ctx.fillStyle = held ? WRITE : FRAME
      ctx.globalAlpha = 0.6
      ctx.fillRect(0, y, black ? KEYS_WIDTH * 0.6 : KEYS_WIDTH - 1, row)
      ctx.globalAlpha = 1
    }
    // Zwischen E und F sowie B und C stoßen zwei weiße Tasten aneinander, sonst teilt die Mitte der schwarzen.
    ctx.fillStyle = "#7d889b"
    if (black) ctx.fillRect(KEYS_WIDTH * 0.6, Math.round(y + row / 2), KEYS_WIDTH, 1)
    else if (pitch % 12 === 0 || pitch % 12 === 5) ctx.fillRect(0, Math.round(y + row) - 1, KEYS_WIDTH, 1)
    if (pitch === hover || (pitch % 12 === 0 && row >= 7)) {
      ctx.fillStyle = "#0d1420"
      ctx.textAlign = "right"
      ctx.fillText(pitchName(pitch), KEYS_WIDTH - 5, y + row / 2 + 0.5)
      ctx.textAlign = "left"
    }
  }
  ctx.fillStyle = colors.strong
  ctx.fillRect(KEYS_WIDTH - 1, 0, 1, height)
  ctx.restore()
}

function drawRuler(ctx: Ctx, { view, colors, roll }: RollPicture, lines: ReturnType<typeof gridLines>): void {
  ctx.fillStyle = colors.head
  ctx.fillRect(0, 0, KEYS_WIDTH + view.width, RULER)
  ctx.save()
  ctx.beginPath()
  ctx.rect(KEYS_WIDTH, 0, view.width, RULER)
  ctx.clip()
  ctx.translate(KEYS_WIDTH, 0)
  for (const line of lines) {
    const x = Math.round(tickToX(view, line.tick))
    const tall = line.kind === "bar" ? (line.label === undefined ? 10 : RULER) : line.kind === "beat" ? 6 : 3
    ctx.fillStyle = colors.strong
    ctx.fillRect(x, RULER - tall, 1, tall)
    if (line.label === undefined) continue
    ctx.fillStyle = TEXT
    ctx.fillText(String(line.label), x + 4, 9)
    if (!line.signature) continue
    ctx.fillStyle = SOFT
    ctx.fillText(line.signature, x + 9 + String(line.label).length * 7, 9)
  }
  const end = tickToX(view, roll.pattern.length)
  ctx.globalAlpha = 0.5
  ctx.fillStyle = "#000000"
  if (end < view.width) ctx.fillRect(Math.max(0, end), 0, view.width, RULER)
  ctx.globalAlpha = 1
  ctx.restore()
}
