// Zeichenfläche der Automation außerhalb von React: Punkte setzen und ziehen, Stift, Auswahlrahmen und Bild. Ausschnitt,
// Raster und Abspielstrich kommen von der Zeitachse. Der Song ändert sich erst beim Loslassen, ein Handgriff ist ein Schritt.
import { curveOf, drawStroke, setPoint } from "../../edit/automation"
import type { AutomationPoint } from "../../edit/automationModel"
import { EditError } from "../../edit/errors"
import type { Section, Song } from "../../types"
import { useStudio } from "../store"
import type { Follower } from "../timeline/controller"
import type { Palette } from "../timeline/palette"
import type { Scene } from "../timeline/scene"
import { surface } from "../timeline/surface"
import { tickToX, xToTick, type View } from "../timeline/view"
import { chosenAt, curveAt, drawLine, fitShift, holdPoints, movePointsBy, putPointAt, shiftPoints, type CurveSpot, type Shift } from "./automationActions"
import { choosePoints, useAutomation } from "./automationStore"
import { drawCurve, shareToY, yToShare } from "./drawCurve"
import { shareOf, valueOf } from "./paramModel"

/** Was die Zeichenfläche von der Zeitachse braucht */
export interface CurveHost {
  readonly view: View
  readonly scene: Scene | null
  snapAt(tick: number): { tick: number; step: number }
  scrollBy(dx: number): void
}
export interface Held {
  ctrl: boolean
  shift: boolean
  alt: boolean
}
/** Was gezeigt wird und wie es heißt */
export interface CurveLook {
  spot: CurveSpot
  color: string
  knob: number
  marks: readonly number[]
  /** Beschriftung am Zeiger: Stelle und Wert */
  note(tick: number, value: number): string
  kindName(kind: Section["kind"]): string
}

const DRAG_PX = 3
const GRAB_PX = 9
/** Finger treffen gröber. */
export const FINGER_PX = 20
/** So nah an der Null rastet der Wert ein. */
const ZERO_PX = 2
/** Mit Umschalt gehen Punkte so viel langsamer als die Hand, wie beim Fader. */
const FINE = 5
const PULL_MAX = 24
/** Der zweite Klick eines Doppelklicks trifft den Punkt, den der erste gesetzt hat. */
const DOUBLE_MS = 600
const NO_POINTS: AutomationPoint[] = []
const NO_KEYS: Held = { ctrl: false, shift: false, alt: false }

interface Drag {
  kind: "move" | "new"
  /** Angefasster oder neuer Punkt */
  hit: { tick: number; value: number }
  points: AutomationPoint[]
  /** Zurückgelegter Weg in Ticks und auf dem Reglerweg, mit Umschalt verkürzt */
  ticks: number
  share: number
  /** Zeit und Wert ändern sich erst, wenn die Hand in ihre Richtung geht. */
  sideways: boolean
  upwards: boolean
  /** Ein Tippen auf einen schon gewählten Punkt wählt nur ihn. */
  tap: number[]
  /** Mit Umschalt auf einem neuen Punkt: Getippt kommt er zur Auswahl dazu, gezogen geht er allein. */
  alone?: boolean
}
interface Pen { kind: "pen"; stroke: Map<number, number>; last: number }
interface Frame { kind: "frame"; tick: number; share: number; before: number[] }
type Press = (Drag | Pen | Frame) & { x: number; y: number; moved: boolean; at: { tick: number; share: number } }

export class CurveTool implements Follower {
  cursor: HTMLElement | null = null
  private canvas: HTMLCanvasElement | null = null
  private look: CurveLook | null = null
  private colors: Palette | null = null
  private frameId = 0
  /** Kurve beim Ansetzen: Ändert sie sich unter der Hand, endet der Zug. */
  private basis: unknown
  /** Läuft vor jedem Bild: Die Zeichenfläche richtet sich nach der Lage der Zeitachse. */
  onPaint: (() => void) | null = null
  private height = 0
  private press: Press | null = null
  private pointer: { x: number; y: number } | null = null
  private held: Held = NO_KEYS
  /** Trefferweite des letzten Klicks: Ein Doppelklick verrät nicht, ob ihn ein Finger gemacht hat. */
  private reach = GRAB_PX
  private fresh = { tick: -1, time: -Infinity }
  private readonly host: CurveHost

  constructor(host: CurveHost) {
    this.host = host
  }

  get active(): boolean {
    return this.press !== null
  }

  attach(canvas: HTMLCanvasElement | null, cursor: HTMLElement | null): void {
    this.canvas = canvas
    this.cursor = cursor
    this.refresh()
  }
  resize(height: number): void {
    this.height = height
    this.refresh()
  }
  setLook(look: CurveLook): void {
    this.look = look
    if (this.press && curveAt(look.spot) !== this.basis) this.cancel()
    this.refresh()
  }

  /** Zeichnet nur diese Fläche neu, nicht die ganze Zeitachse. */
  refresh(): void {
    if (this.frameId || !this.canvas) return
    this.frameId = requestAnimationFrame(() => {
      this.frameId = 0
      if (this.colors) this.paint(this.colors)
    })
  }

  /** Punkt unter dem Zeiger, bei mehreren der nächste */
  hit(x: number, y: number, reach = GRAB_PX): AutomationPoint | null {
    const { look, height, host } = this
    if (!look) return null
    let [best, near] = [null as AutomationPoint | null, reach]
    for (const p of curveAt(look.spot)?.points ?? NO_POINTS) {
      const away = Math.hypot(tickToX(host.view, p.tick) - x, shareToY(shareOf(look.spot.param, p.value), height) - y)
      if (away <= near) [best, near] = [p, away]
    }
    return best
  }

  // --- Maus und Finger ---

  down(x: number, y: number, held: Held, reach = GRAB_PX): void {
    this.cancel()
    const { look, host } = this
    if (!look || !host.scene) return
    this.held = held
    this.reach = reach
    this.pointer = { x, y }
    this.basis = curveAt(look.spot)
    const at = this.place()
    const base = { x, y, at, moved: false }
    const { tool, chosen } = useAutomation.getState()
    const more = held.ctrl || held.shift
    if (tool === "pen" && !more) {
      this.press = { ...base, kind: "pen", stroke: new Map(), last: -1 }
      this.write()
      return this.refresh()
    }
    const hit = this.hit(x, y, reach)
    if (!hit && (tool === "frame" || more)) this.press = { ...base, kind: "frame", tick: at.tick, share: at.share, before: more ? [...chosen] : [] }
    else if (hit) {
      const tap = more && chosen.has(hit.tick) ? [...chosen].filter((t) => t !== hit.tick) : more ? [...chosen, hit.tick] : [hit.tick]
      if (!chosen.has(hit.tick)) choosePoints(more ? tap : [hit.tick])
      this.press = { ...base, kind: "move", hit, points: chosenAt(look.spot), ticks: 0, share: 0, sideways: false, upwards: false, tap, alone: held.shift && !held.ctrl && !chosen.has(hit.tick) }
    } else {
      const { param } = look.spot
      const point = { tick: this.snapped(at.tick, held.alt), value: valueOf(param, this.magnet(at.share)) }
      choosePoints([])
      this.press = { ...base, kind: "new", hit: point, points: [], ticks: 0, share: 0, sideways: false, upwards: false, tap: [] }
    }
    this.refresh()
  }

  move(x: number, y: number, held: Held): void {
    this.held = held
    this.pointer = { x, y }
    const { press } = this
    if (press) {
      if (Math.hypot(x - press.x, y - press.y) >= DRAG_PX) press.moved = true
      if (press.moved && press.kind === "move" && press.alone) {
        press.alone = false
        choosePoints([press.hit.tick])
        press.points = chosenAt(this.look!.spot)
      }
      if (press.kind === "pen") this.write()
      else if (press.kind === "frame") this.frame(press)
      else this.pull(press)
    }
    this.refresh()
  }

  /** Tasten wirken auch ohne Mausbewegung. */
  hold(held: Held): void {
    if (this.press && this.pointer) this.move(this.pointer.x, this.pointer.y, held)
  }

  up(): void {
    const { press, look } = this
    if (!press || !look) return
    const shift = press.kind === "move" || press.kind === "new" ? this.shift(press) : null
    this.press = null
    this.refresh()
    if (press.kind === "pen") {
      const stroke = [...press.stroke].map(([tick, value]) => ({ tick, value }))
      // Nur getippt: ein Punkt, kein Strich
      return stroke.length === 1 ? putPointAt(look.spot, stroke[0].tick, stroke[0].value) : drawLine(look.spot, stroke)
    }
    if (press.kind === "frame") {
      if (!press.moved) choosePoints(press.before)
      return
    }
    if (press.kind === "new") {
      const tick = press.hit.tick + shift!.ticks
      this.fresh = { tick, time: performance.now() }
      return putPointAt(look.spot, tick, shift!.to)
    }
    if (!press.moved) return choosePoints(press.tap)
    if (shift!.ticks !== 0 || shift!.to !== shift!.from) movePointsBy(look.spot, press.points, shift!)
  }

  /** Doppelklick auf einen Punkt: halten oder weiterlaufen. Der eben erst gesetzte bleibt, wie er ist. */
  double(x: number, y: number): void {
    const hit = this.hit(x, y, this.reach)
    if (!hit || !this.look || useAutomation.getState().tool === "pen") return
    if (hit.tick !== this.fresh.tick || performance.now() - this.fresh.time > DOUBLE_MS) holdPoints(this.look.spot, [hit.tick])
  }

  leave(): void {
    if (this.press) return
    this.pointer = null
    this.refresh()
  }

  cancel(): void {
    if (this.press?.kind === "frame") choosePoints(this.press.before)
    this.press = null
    this.refresh()
  }

  // --- Innen ---

  /** Songstelle und Stelle auf dem Reglerweg unter dem Zeiger. Außerhalb gilt der Rand. */
  private place(): { tick: number; share: number } {
    const { view, scene } = this.host
    const { x, y } = this.pointer!
    return { tick: Math.min(scene?.end ?? 0, xToTick(view, Math.min(Math.max(0, x), view.width))), share: yToShare(y, this.height) }
  }

  private snapped(tick: number, free: boolean): number {
    const end = this.host.scene?.end ?? 0
    return Math.min(end, Math.max(0, Math.round(free ? tick : this.host.snapAt(tick).tick)))
  }

  private magnet(share: number): number {
    const zero = shareOf(this.look!.spot.param, 0)
    if (zero <= 0 || zero >= 1 || this.held.shift) return share
    return Math.abs(share - zero) * (this.height - 2 * DRAG_PX) <= ZERO_PX ? zero : share
  }

  private pull(press: Press & Drag): void {
    const at = this.place()
    const slow = this.held.shift ? FINE : 1
    press.ticks += (at.tick - press.at.tick) / slow
    press.share += (at.share - press.at.share) / slow
    press.at = at
    if (Math.abs(this.pointer!.x - press.x) >= DRAG_PX) press.sideways = true
    if (Math.abs(this.pointer!.y - press.y) >= DRAG_PX) press.upwards = true
  }

  /** Verschiebung, wie sie beim Loslassen gilt */
  private shift({ kind, hit, points, ticks, share, sideways, upwards }: Drag): Shift {
    const { param } = this.look!.spot
    const free = this.held.alt || this.held.shift
    const wanted = sideways ? this.snapped(hit.tick + ticks, free) - hit.tick : 0
    const last = points[points.length - 1]
    // Kein Punkt rückt hinter das Ende der Zeitachse, dort sähe man ihn nicht mehr.
    const room = last ? Math.max(0, (this.host.scene?.end ?? 0) - last.tick) : Infinity
    return {
      ticks: kind === "new" ? wanted : fitShift(points, Math.min(wanted, room)),
      from: hit.value, to: upwards ? valueOf(param, this.magnet(shareOf(param, hit.value) + share)) : hit.value,
    }
  }

  private write(): void {
    const { press, look } = this
    if (press?.kind !== "pen" || !look) return
    const { tick, share } = this.place()
    const at = Math.round(tick)
    // Zurück über die eigene Linie: Der letzte Strich gilt, was dazwischen lag, fällt weg.
    if (press.last >= 0) {
      const [a, b] = [Math.min(at, press.last), Math.max(at, press.last)]
      for (const t of [...press.stroke.keys()]) if (t > a && t < b) press.stroke.delete(t)
    }
    press.stroke.set(at, valueOf(look.spot.param, this.magnet(share)))
    press.last = at
  }

  private frame(press: Press & Frame): void {
    if (!press.moved) return
    const at = this.place()
    const { param } = this.look!.spot
    const [from, to] = [Math.min(at.tick, press.tick), Math.max(at.tick, press.tick)]
    const [low, high] = [Math.min(at.share, press.share), Math.max(at.share, press.share)]
    const inside = (curveAt(this.look!.spot)?.points ?? NO_POINTS).filter((p) => {
      const share = shareOf(param, p.value)
      return p.tick >= from && p.tick <= to && share >= low && share <= high
    })
    choosePoints([...press.before, ...inside.map((p) => p.tick)])
  }

  /** Der Song, wie er nach dem Loslassen aussähe */
  private preview(song: Song): Song {
    const { press, look } = this
    if (!press || !look || press.kind === "frame") return song
    const { spot } = look
    try {
      if (press.kind === "pen") {
        const stroke = [...press.stroke].map(([tick, value]) => ({ tick, value }))
        return stroke.length === 1 ? setPoint(song, spot.owner, spot.param, stroke[0].tick, stroke[0].value) : drawStroke(song, spot.owner, spot.param, stroke)
      }
      const shift = this.shift(press)
      if (press.kind === "new") return setPoint(song, spot.owner, spot.param, press.hit.tick + shift.ticks, shift.to)
      return press.moved ? shiftPoints(song, spot, press.points, shift) : song
    } catch (e) {
      if (!(e instanceof EditError)) throw e
      return song          // zu viele Punkte: Beim Loslassen kommt die Meldung
    }
  }

  paint(colors: Palette): void {
    this.colors = colors
    this.onPaint?.()
    const { canvas, look, height, press, pointer } = this
    const { scene, view } = this.host
    const { song } = useStudio.getState()
    if (!canvas || !look || !scene || !song || view.width < 1 || height < 1) return
    const ctx = surface(canvas, view.width, height)
    if (!ctx) return
    const { spot, color, knob, marks } = look
    const shown = this.preview(song)
    const curve = curveOf(shown, spot.owner, spot.param)
    const drag = press?.kind === "move" || press?.kind === "new" ? press : null
    const shift = drag && this.shift(drag)
    const chosen = drag?.kind === "new" ? new Set([drag.hit.tick + shift!.ticks])
      : drag?.moved ? new Set(drag.points.map((p) => p.tick + shift!.ticks)) : useAutomation.getState().chosen
    let note = null
    if (drag && shift) {
      const tick = drag.hit.tick + shift.ticks
      const value = curve?.points.find((p) => p.tick === tick)?.value ?? shift.to          // an der Grenze halten alle an
      note = { x: tickToX(view, tick), y: shareToY(shareOf(spot.param, value), height), text: look.note(tick, value) }
    } else if (pointer && pointer.x >= 0 && pointer.x <= view.width && press?.kind !== "frame") {
      const over = press ? null : this.hit(pointer.x, pointer.y)
      const at = this.place()
      const tick = over?.tick ?? (press || useAutomation.getState().tool === "pen" ? Math.round(at.tick) : this.snapped(at.tick, this.held.alt))
      note = { ...pointer, text: look.note(tick, over?.value ?? valueOf(spot.param, this.magnet(at.share))) }
    }
    let frame = null
    if (press?.kind === "frame" && press.moved && pointer) {
      const [x, y] = [tickToX(view, press.tick), shareToY(press.share, height)]
      frame = { x: Math.min(x, pointer.x), y: Math.min(y, pointer.y), width: Math.abs(x - pointer.x), height: Math.abs(y - pointer.y) }
    }
    drawCurve(ctx, {
      scene, view, height, colors, color, param: spot.param, points: curve?.points ?? NO_POINTS, on: curve?.on ?? true, knob, marks, chosen, frame, note, kindName: look.kindName,
    })
    if (press) this.roll()
  }

  /** Am Rand gehalten rollt die Zeitachse weiter. */
  private roll(): void {
    const { x, y } = this.pointer!
    const { view } = this.host
    const over = x < 0 ? x : x > view.width ? x - view.width : 0
    if (over === 0) return
    const { scroll } = view
    this.host.scrollBy(Math.max(-PULL_MAX, Math.min(PULL_MAX, over / 2)))
    if (this.host.view.scroll !== scroll) this.move(x, y, this.held)
  }
}
