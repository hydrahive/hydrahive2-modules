// Maus auf den Blöcken: Klick, Auswahlrahmen und Ziehen. Läuft außerhalb von React, damit ein Bild nur das Zeichnen kostet.
import { select, selected } from "../selection"
import { blocksIn, hitBlock, type Area, type Hit } from "./hit"
import type { Scene } from "./scene"
import { xToTick, type View } from "./view"

/** Was das Werkzeug von der Zeitachse braucht */
export interface BlockHost {
  readonly view: View
  readonly scene: Scene | null
  scrollBy(dx: number): void
  invalidate(): void
  setCursor(cursor: string): void
}

/** Gehaltene Tasten: Strg (oder Cmd), Umschalt, Alt */
export interface Held {
  ctrl: boolean
  shift: boolean
  alt: boolean
}

interface Press {
  x: number
  y: number
  tick: number
  hit: Hit | null
  moved: boolean
  /** Auswahl vor dem Drücken */
  before: ReadonlySet<string>
}

const DRAG_PX = 4

export class BlockTool {
  area: Area | null = null
  private press: Press | null = null
  private held: Held = { ctrl: false, shift: false, alt: false }
  private at = { x: 0, y: 0 }

  private readonly host: BlockHost

  constructor(host: BlockHost) {
    this.host = host
  }

  /** Es wird gerade gezogen. */
  get active(): boolean {
    return this.press?.moved ?? false
  }

  down(x: number, y: number, held: Held): void {
    const { scene, view } = this.host
    if (!scene) return
    const hit = hitBlock(scene, view, x, y)
    this.press = { x, y, tick: xToTick(view, x), hit, moved: false, before: selected() }
    this.held = held
    // Sofort zeigen, was gemeint ist. Alles andere entscheidet sich beim Loslassen oder Ziehen.
    if (hit && !held.ctrl && !held.shift && !selected().has(hit.block.id)) select([hit.block.id])
  }

  move(x: number, y: number, held: Held): void {
    const { press, host } = this
    if (!press) return this.hover(x, y)
    if (!press.moved) {
      if (Math.hypot(x - press.x, y - press.y) < DRAG_PX) return
      press.moved = true
      this.begin(press)
    }
    // Über den Rand hinausgezogen: Der Ausschnitt geht mit
    if (x < 0) host.scrollBy(x)
    else if (x > host.view.width) host.scrollBy(x - host.view.width)
    this.at = { x: Math.min(Math.max(0, x), host.view.width), y }
    this.hold(held)
  }

  /** Tasten wirken auch ohne Mausbewegung. */
  hold(held: Held): void {
    this.held = held
    if (this.press?.moved && !this.press.hit) this.frame(this.press)
  }

  up(): void {
    const { press } = this
    this.reset()
    if (press && !press.moved) this.click(press)
  }

  /** Bricht das Ziehen ab. `false`: Es gab nichts abzubrechen. */
  cancel(): boolean {
    const { press } = this
    if (!press) return false
    this.reset()
    select(press.before)
    return true
  }

  private begin({ hit }: Press): void {
    if (hit && !selected().has(hit.block.id)) select([hit.block.id])
  }

  private click({ hit, before }: Press): void {
    const { ctrl, shift } = this.held
    if (!hit) {
      if (!ctrl && !shift) select([])
      return
    }
    const { id } = hit.block
    if (ctrl && before.has(id)) select([...before].filter((x) => x !== id))
    else select(ctrl || shift ? [...before, id] : [id])
  }

  private frame(press: Press): void {
    const { scene, view } = this.host
    if (!scene) return
    const tick = xToTick(view, this.at.x)
    this.area = {
      from: Math.min(tick, press.tick), to: Math.max(tick, press.tick),
      top: Math.min(this.at.y, press.y), bottom: Math.max(this.at.y, press.y),
    }
    select([...(this.held.ctrl || this.held.shift ? press.before : []), ...blocksIn(scene, this.area)])
    this.host.invalidate()
  }

  private hover(x: number, y: number): void {
    const { scene, view } = this.host
    this.host.setCursor(scene && hitBlock(scene, view, x, y) ? "pointer" : "")
  }

  private reset(): void {
    this.press = null
    this.area = null
    this.host.invalidate()
  }
}
