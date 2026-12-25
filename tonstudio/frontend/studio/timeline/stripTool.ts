// Maus auf den Leisten für Akkorde, Tempo und Takt: auswählen und ziehen. Läuft außerhalb von React wie sectionTool.ts,
// der Song ändert sich erst beim Loslassen.
import { EditError } from "../../edit/errors"
import { isFixed, moved, moveSpot } from "../stripActions"
import { useStudio } from "../store"
import { pointsOf, pointText, useStrips, type Spot, type StripKind, type StripPoints, type Words } from "../strips"
import type { BlockHost } from "./blockTool"
import { drawStrips, lastUpTo } from "./drawStrips"
import { STRIPS_HEIGHT } from "./layout"
import type { Palette } from "./palette"
import { surface } from "./surface"
import { tickToX, xToTick } from "./view"

const DRAG_PX = 3
/** So weit links vom Eintrag greift man ihn noch */
const GRAB_PX = 5
const CHAR_PX = 7

export class StripTool {
  /** Fehlt, solange die Leisten eingeklappt sind */
  canvas: HTMLCanvasElement | null = null
  words: Words = { language: "de", noChord: "N.C." }
  /** Einträge, wie sie nach dem Loslassen lägen */
  preview: StripPoints | null = null
  private press: { x: number; spot: Spot; moved: boolean; to: number } | null = null
  private readonly host: BlockHost

  constructor(host: BlockHost) {
    this.host = host
  }

  get active(): boolean {
    return this.press?.moved ?? false
  }
  get pressed(): boolean {
    return this.press !== null
  }

  /** Eintrag unter dem Zeiger: seine Beschriftung samt einem schmalen Rand davor */
  hit(kind: StripKind, x: number): Spot | null {
    const { scene, view } = this.host
    if (!scene) return null
    const list = pointsOf(scene.points, kind)
    const near = lastUpTo(list, xToTick(view, x + GRAB_PX))
    if (near < 0) return null
    const left = tickToX(view, list[near].tick)
    return x < left + pointText(list[near], this.words).length * CHAR_PX + 8 ? { kind, tick: list[near].tick } : null
  }

  /** Songstelle unter dem Zeiger, auf dem Raster */
  tickAt(x: number, free = false): number {
    const tick = Math.max(0, xToTick(this.host.view, x))
    return Math.round(free ? tick : this.host.snapAt(tick).tick)
  }

  down(kind: StripKind, x: number): void {
    const spot = this.hit(kind, x)
    useStrips.setState({ selected: spot })
    if (spot && !isFixed(spot)) this.press = { x, spot, moved: false, to: spot.tick }
  }

  move(x: number, free: boolean): void {
    const { press, host } = this
    if (!press || (!press.moved && Math.abs(x - press.x) < DRAG_PX)) return
    press.moved = true
    const { width } = host.view
    if (x < 0) host.scrollBy(x)
    else if (x > width) host.scrollBy(x - width)
    const { song } = useStudio.getState()
    if (!song) return
    // Vom Eintrag aus gerechnet, nicht vom Zeiger: Sonst spränge er beim Anfassen
    press.to = this.tickAt(tickToX(host.view, press.spot.tick) + Math.min(Math.max(0, x), width) - press.x, free)
    try {
      this.preview = moved(song, press.spot, press.to)
    } catch (e) {
      if (!(e instanceof EditError)) throw e
      this.preview = null
    }
    host.invalidate()
  }

  up(): void {
    const { press } = this
    this.cancel()
    if (press?.moved) moveSpot(press.spot, press.to)
  }

  cancel(): void {
    if (!this.press) return
    this.press = null
    this.preview = null
    this.host.invalidate()
  }

  paint(colors: Palette): void {
    const { scene, view } = this.host
    const ctx = this.canvas && surface(this.canvas, view.width, STRIPS_HEIGHT)
    if (ctx && scene) drawStrips(ctx, this.preview ?? scene.points, view, colors, this.words, this.active ? null : useStrips.getState().selected)
  }
}
