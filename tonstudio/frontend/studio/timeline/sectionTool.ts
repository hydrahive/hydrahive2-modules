// Maus auf der Abschnittsleiste: Grenzen ziehen. Läuft außerhalb von React wie blockTool.ts, der Song ändert sich erst
// beim Loslassen.
import { EditError } from "../../edit/errors"
import { resizeSection, type Bounds } from "../../edit/sections"
import type { Section } from "../../types"
import { boundSection } from "../sectionActions"
import { useStudio } from "../store"
import type { BlockHost } from "./blockTool"
import { tickToX, xToTick, type View } from "./view"

const EDGE_PX = 6
/** Schmalere Abschnitte haben keine Ränder zum Ziehen, sonst ließen sie sich nicht mehr anklicken. */
const MIN_EDGES_PX = 4 * EDGE_PX
const DRAG_PX = 3

export interface SectionHit {
  section: Section
  zone: "start" | "end" | "body"
}

/** Welcher Abschnitt liegt unter dem Zeiger? An einer gemeinsamen Grenze gilt der, auf dessen Seite er steht. */
export function hitSection(sections: readonly Section[], view: View, x: number): SectionHit | null {
  const section = sections.find((s) => x >= tickToX(view, s.tick_start) && x < tickToX(view, s.tick_end))
  if (!section) return null
  const left = tickToX(view, section.tick_start)
  const right = tickToX(view, section.tick_end)
  const edges = right - left >= MIN_EDGES_PX
  return { section, zone: edges && x < left + EDGE_PX ? "start" : edges && x >= right - EDGE_PX ? "end" : "body" }
}

export class SectionTool {
  /** Abschnitte, wie sie nach dem Loslassen lägen */
  preview: readonly Section[] | null = null
  private press: { x: number; hit: SectionHit; moved: boolean; to: Partial<Bounds> | null } | null = null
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

  hit(x: number): SectionHit | null {
    const { scene, view } = this.host
    return scene && hitSection(scene.sections, view, x)
  }

  /** `true`: Hier lässt sich eine Grenze ziehen. */
  down(x: number): boolean {
    const hit = this.hit(x)
    if (!hit || hit.zone === "body") return false
    this.press = { x, hit, moved: false, to: null }
    return true
  }

  move(x: number, free: boolean): void {
    const { press, host } = this
    if (!press) return
    if (!press.moved && Math.abs(x - press.x) < DRAG_PX) return
    press.moved = true
    const { width } = host.view
    if (x < 0) host.scrollBy(x)
    else if (x > width) host.scrollBy(x - width)
    const { song } = useStudio.getState()
    if (!song) return
    const { section, zone } = press.hit
    // Vom Rand aus gerechnet, nicht vom Zeiger: Sonst spränge die Grenze beim Anfassen
    const edge = zone === "start" ? section.tick_start : section.tick_end
    const target = xToTick(host.view, tickToX(host.view, edge) + Math.min(Math.max(0, x), width) - press.x)
    const tick = Math.round(free ? target : host.snapAt(target).tick)
    press.to = zone === "start" ? { tick_start: tick } : { tick_end: tick }
    try {
      this.preview = resizeSection(song, section.id, press.to).sections
    } catch (e) {
      if (!(e instanceof EditError)) throw e
      this.preview = null          // zu viele Abschnitte: Die Meldung kommt beim Loslassen
    }
    host.invalidate()
  }

  up(): void {
    const { press } = this
    this.cancel()
    if (press?.moved && press.to) boundSection(press.hit.section.id, press.to)
  }

  cancel(): void {
    if (!this.press) return
    this.press = null
    this.preview = null
    this.host.invalidate()
  }
}
