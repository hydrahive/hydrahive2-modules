// Leiste unter den Noten außerhalb von React: Zeichnen mit der Maus, Vorschau und Bild. Ausschnitt, Raster und Abspielstrich
// kommen von der Pianorolle. Der Song ändert sich erst beim Loslassen.
import {
  drawLane, drawPedal, drawVelocity, eraseEvents, eventsWithin, highestValue, isSwitch, standardValue, type LaneEdit,
} from "../../../edit/lanes"
import type { NoteEdit, NoteSet } from "../../../edit/noteList"
import { cellsOf, type Stroke, type StrokePoint } from "../../../edit/stroke"
import type { Pattern } from "../../../types"
import type { SnapMode } from "../../timeline/grid"
import type { Palette } from "../../timeline/palette"
import { surface } from "../../timeline/surface"
import { xToTick, type View } from "../../timeline/view"
import { KEYS_WIDTH } from "../drawRoll"
import { chosenNotes } from "../noteSelection"
import type { Roll } from "../roll"
import { drawStrip } from "./drawStrip"
import { saveLane, saveVelocity } from "./laneActions"
import { laneBefore, laneOf, laneRaster, PAD, VELOCITY_LANE, type LaneId } from "./laneModel"
import { useLane, type LaneShape } from "./laneStore"

/** Was die Leiste von der Pianorolle braucht */
export interface LaneHost {
  readonly view: View
  readonly roll: Roll | null
  getSnap(): SnapMode
  /** `false`: Weiter geht es nicht. */
  panBy(dx: number, dy: number): boolean
  invalidate(): void
}

/** So nah an der Mitte rastet das Tonhöhenrad ein. */
const CENTER_PX = 3
const PULL_MAX = 24

interface Press {
  pattern: Pattern
  patternId: string
  id: LaneId
  shape: LaneShape
  raster: { step: number; origin: number }
  points: StrokePoint[]
  /** Auswahl beim Ansetzen, `null` ohne */
  chosen: NoteSet | null
  before: number
}
type Change = { notes: NoteEdit } | { events: LaneEdit }

export class LaneTool {
  cursor: HTMLElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private colors: Palette | null = null
  private height = 0
  private press: Press | null = null
  /** Zeiger ab der linken oberen Ecke der Zeichenfläche, `null` außerhalb */
  private at: { x: number; y: number } | null = null
  private entry: { roll: Roll; patterns: unknown; id: LaneId; value: number } | null = null
  private readonly host: LaneHost
  /** Patterns des offenen Songs */
  private readonly patterns: () => Record<string, Pattern>

  constructor(host: LaneHost, patterns: () => Record<string, Pattern>) {
    this.host = host
    this.patterns = patterns
  }

  get active(): boolean {
    return this.press !== null
  }

  attach(canvas: HTMLCanvasElement | null, cursor: HTMLElement | null, colors: Palette | null): void {
    this.canvas = canvas
    this.cursor = cursor
    this.colors = colors
    this.host.invalidate()
  }
  resize(height: number): void {
    this.height = height
    this.host.invalidate()
  }

  // --- Maus ---

  /** `alt`: ohne Einrasten */
  down(x: number, y: number, alt = false): void {
    const { roll, view } = this.host
    const { id, shape } = useLane.getState()
    this.cancel()
    if (!roll || x < 0 || xToTick(view, x) >= roll.pattern.length) return
    const tick = xToTick(view, x)
    const chosen = chosenNotes()
    this.press = {
      pattern: roll.pattern, patternId: roll.part.pattern_id, id, shape: id === VELOCITY_LANE && shape === "erase" ? "free" : shape,
      // Beim Anschlag bekommt jeder Strich den Wert, an dem die Maus ihn kreuzt, nicht den eines ganzen Rasterfelds.
      raster: laneRaster(roll.bars, tick, view.scale, alt || id === VELOCITY_LANE ? "off" : this.host.getSnap()),
      points: [], chosen: chosen.size > 0 ? chosen : null, before: this.before(id),
    }
    this.move(x, y)
  }

  move(x: number, y: number): void {
    this.at = { x, y }
    if (this.press) {
      const { points, pattern, shape } = this.press
      const { view } = this.host
      const tick = Math.min(pattern.length - 1, xToTick(view, Math.min(Math.max(0, x), view.width)))
      const point = { tick, value: this.valueAt(y) }
      // Linie und Kurve brauchen nur Anfang und Ende.
      if (shape !== "free" && points.length > 1) points[1] = point
      else points.push(point)
    }
    this.host.invalidate()
  }

  up(): void {
    const { press } = this
    const change = this.change()
    this.press = null
    this.host.invalidate()
    if (!press || !change) return
    if ("notes" in change) saveVelocity(press.patternId, change.notes)
    else saveLane(press.patternId, press.id, change.events, press.shape === "erase")
  }

  cancel(): void {
    if (this.press) this.host.invalidate()
    this.press = null
  }

  leave(): void {
    if (this.press) return
    this.at = null
    this.host.invalidate()
  }

  /** Der Song hat sich unter der Hand geändert. */
  check(roll: Roll): void {
    if (this.press && this.press.pattern !== roll.pattern) this.cancel()
  }

  /** Wert auf dieser Höhe */
  valueAt(y: number): number {
    const lane = laneOf(useLane.getState().id)
    const inner = Math.max(1, this.height - 2 * PAD)
    const share = 1 - Math.min(1, Math.max(0, (y - PAD) / inner))
    if (!lane) return Math.max(1, Math.round(share * 127))
    if (lane.type === "bend" && Math.abs(share - 0.5) * inner <= CENTER_PX) return standardValue(lane)
    const value = Math.round(share * highestValue(lane))
    return isSwitch(lane) ? (value >= 64 ? 127 : 0) : value
  }

  // --- Innen ---

  /** Reglerstand beim Eintritt in den Block, einmal je Songstand gerechnet */
  private before(id: LaneId): number {
    const { roll } = this.host
    const lane = laneOf(id)
    if (!roll || !lane) return 0
    const patterns = this.patterns()
    if (this.entry?.roll !== roll || this.entry.patterns !== patterns || this.entry.id !== id) {
      this.entry = { roll, patterns, id, value: laneBefore(patterns, roll.track, roll.part, lane) }
    }
    return this.entry.value
  }

  /** Ergebnis der gezogenen Form, immer vom Ausgangszustand aus */
  private change(): Change | null {
    const { press } = this
    if (!press || press.points.length === 0) return null
    const { pattern, points, raster, id, shape, before } = press
    const { bend, hold } = useLane.getState()
    const from = points[0]
    const to = points[points.length - 1]
    const stroke: Stroke = shape === "line" ? { kind: "line", from, to }
      : shape === "curve" ? { kind: "curve", from, to, bend: bend / 100 } : { kind: "free", points }
    const lane = laneOf(id)
    if (!lane) return { notes: drawVelocity(pattern, press.chosen, stroke, raster) }
    if (shape !== "erase" && !isSwitch(lane)) return { events: drawLane(pattern, lane, stroke, { ...raster, before, hold }) }
    // Pedal und Löschen kennen nur einen Bereich in ganzen Rasterfeldern.
    const cells = cellsOf({ kind: "line", from, to }, raster.step, raster.origin)!
    const range = { from: cells.startOf(0), to: cells.startOf(cells.values.length) }
    if (shape === "erase") return { events: eraseEvents(pattern, lane, eventsWithin(pattern, lane, range)) }
    return { events: drawPedal(pattern, { ...range, down: from.value >= 64 }, { lane, before }) }
  }

  paint(): void {
    const { canvas, colors, height } = this
    const { roll, view } = this.host
    if (!canvas || !colors || !roll || view.width < 1 || height < 1) return
    const ctx = surface(canvas, KEYS_WIDTH + view.width, height)
    if (!ctx) return
    const { id } = useLane.getState()
    const change = this.change()
    let { pattern } = roll
    let chosen = chosenNotes()
    if (change && "notes" in change) {
      pattern = { ...pattern, notes: change.notes.notes as Pattern["notes"] }
      chosen = change.notes.chosen
    } else if (change) pattern = { ...pattern, events: change.events.events as Pattern["events"] }
    drawStrip(ctx, {
      roll, pattern, view, height, colors, id, chosen, before: this.before(id),
      pointer: this.at && { ...this.at, value: this.valueAt(this.at.y) },
    })
    if (this.press) this.pull()
  }

  /** Am Rand gehalten rollt die Ansicht weiter. */
  private pull(): void {
    const { at } = this
    const { width } = this.host.view
    if (!at) return
    const over = at.x < 0 ? at.x : at.x > width ? at.x - width : 0
    if (over !== 0 && this.host.panBy(Math.max(-PULL_MAX, Math.min(PULL_MAX, over / 2)), 0)) this.move(at.x, at.y)
  }
}
