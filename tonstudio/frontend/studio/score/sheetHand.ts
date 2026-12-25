// Maus, Finger und Stift auf dem Notenblatt: Köpfe ziehen, neue Noten setzen, Vorschau zeigen. Ein kurzer Klick bleibt ein Klick.
// Ohne React.
import type { SongScore } from "../../score/songScore"
import { stageOfPitch } from "../../score/staves"
import { refuseFrozen } from "../blockActions"
import { VELOCITY } from "../piano/roll"
import { audition, usePlayer } from "../player"
import { useStudio } from "../store"
import type { SheetCursor } from "./sheetCursor"
import { SheetDrag } from "./sheetDrag"
import { drawGhost, isOff } from "./sheetGhost"
import type { HandTexts, HeadHit } from "./sheetPage"
import { penTarget, targetAtCursor, writeNote } from "./sheetPen"
import { placeOf } from "./sheetPoints"
import { useSheetTool } from "./sheetTool"
import type { SheetView } from "./sheetView"

/** Ab diesem Weg ist es ein Zug (Pixel). */
const START = 4
/** So lange liegt ein Finger still, bis er greift (ms), und so weit darf er dabei wandern (Pixel). */
const LONG = 400, STILL = 8

export interface HandParts {
  host: HTMLElement
  /** Liegt über dem Papier, für die Vorschau */
  ghost: SVGElement
}
interface Press {
  pointer: number
  x: number
  y: number
  hit: HeadHit
  /** Ein Finger, der noch nicht gegriffen hat, rollt das Blatt. */
  waiting: boolean
}

export class SheetHand {
  texts: HandTexts | null = null
  private readonly parts: HandParts
  private readonly view: SheetView
  private readonly cursor: SheetCursor
  private readonly off = new AbortController()
  private press: Press | null = null
  private drag: SheetDrag | null = null
  private timer = 0
  /** Nach einem Zug kommt noch ein Klick, der nichts mehr bedeutet. */
  private spent = false
  private heard: number | null = null

  constructor(parts: HandParts, view: SheetView, cursor: SheetCursor) {
    this.parts = parts
    this.view = view
    this.cursor = cursor
    const { host } = parts, { signal } = this.off
    host.addEventListener("pointerdown", this.down, { signal })
    host.addEventListener("pointermove", this.moveTo, { signal })
    host.addEventListener("pointerup", this.up, { signal })
    host.addEventListener("pointercancel", () => this.cancel(), { signal })
    host.addEventListener("pointerleave", () => { if (!this.drag) this.clear() }, { signal })
    // Hat der Finger gegriffen, rollt das Blatt nicht mehr mit.
    host.addEventListener("touchmove", (e) => { if (this.drag) e.preventDefault() }, { signal, passive: false })
    host.addEventListener("contextmenu", (e) => { if (this.drag) e.preventDefault() }, { signal })
  }

  stop(): void {
    this.cancel()
    this.off.abort()
  }

  private at(e: { clientX: number; clientY: number }): [number, number] {
    const { left, top } = this.parts.host.getBoundingClientRect()
    return [e.clientX - left, e.clientY - top]
  }
  private clear = (): void => this.parts.ghost.replaceChildren()

  private readonly down = (e: PointerEvent): void => {
    if (this.press) return void this.cancel()
    this.spent = false
    if (e.button !== 0) return
    const [x, y] = this.at(e), hit = this.view.headAt(x, y)
    if (!hit) return
    const touch = e.pointerType === "touch"
    this.press = { pointer: e.pointerId, x, y, hit, waiting: touch }
    if (touch) this.timer = window.setTimeout(() => {
      if (!this.press) return
      this.press.waiting = false
      if (this.begin(0, 1)) this.show(0, 0, false, false)
    }, LONG)
  }

  private begin(dx: number, dy: number): boolean {
    const { press } = this
    if (!press) return false
    this.spent = true
    const drag = SheetDrag.begin(this.view, press.hit, dx, dy)
    if (!drag || drag.track.frozen) {
      this.press = null
      if (drag) {
        refuseFrozen(drag.track.id)
        this.texts?.refused("frozen")
      }
      return false
    }
    this.drag = drag
    this.heard = press.hit.head.pitch
    this.parts.host.setPointerCapture(press.pointer)
    this.parts.host.dataset.dragging = ""
    this.cursor.hold(true)
    return true
  }

  private readonly moveTo = (e: PointerEvent): void => {
    const [x, y] = this.at(e), { press } = this
    if (!press) return this.hover(e, x, y)
    if (e.pointerId !== press.pointer) return
    const dx = x - press.x, dy = y - press.y, far = Math.hypot(dx, dy)
    if (press.waiting) {
      if (far > STILL) this.cancel()
      return
    }
    if (!this.drag && (far < START || !this.begin(dx, dy))) return
    if (this.drag?.stale) this.cancel()
    else if (isOff(this.parts.host, e)) this.clear()
    else this.show(dx, dy, e.altKey, e.shiftKey)
  }

  private show(dx: number, dy: number, alt: boolean, shift: boolean): void {
    const { drag } = this, preview = drag?.update(dx, dy, alt, shift)
    if (!drag || !preview) return
    const { pitch, heads } = preview, { id, transpose, instrument } = drag.track
    drawGhost(this.parts.ghost, this.parts.host, heads, this.texts?.name(pitch, instrument.drums) ?? "", "move")
    if (pitch !== this.heard && usePlayer.getState().state !== "playing") void audition(id, pitch - transpose, VELOCITY)
    this.heard = pitch
  }

  private readonly up = (e: PointerEvent): void => {
    if (e.pointerId !== this.press?.pointer) return
    // Daneben losgelassen heißt: doch nicht.
    if (this.drag && isOff(this.parts.host, e)) return void this.cancel()
    const { drag } = this, { refused } = useStudio.getState()
    this.end()
    if (!drag) return
    if (drag.drop()) this.texts?.changed(drag.tick)
    else if (drag.refused || useStudio.getState().refused !== refused) this.texts?.refused(drag.refused ?? "frozen")
  }

  private end(): void {
    window.clearTimeout(this.timer)
    this.press = null
    if (!this.drag) return
    this.drag = null
    delete this.parts.host.dataset.dragging
    this.cursor.hold(false)
    this.clear()
  }

  /** Bricht einen Zug ab. `false`: Es gab keinen. */
  cancel(): boolean {
    const had = this.drag !== null
    this.end()
    this.clear()
    if (had) this.texts?.cancelled()
    return had
  }
  get dragging(): boolean {
    return this.drag !== null
  }

  private hover(e: PointerEvent, x: number, y: number): void {
    const to = useSheetTool.getState().pen && e.pointerType !== "touch" ? penTarget(this.view, x, y, e.altKey) : null
    const head = to && placeOf(this.view.paper, to.tick, to.row, stageOfPitch(to.pitch, to.score.tonality, to.drums))
    if (to && head) drawGhost(this.parts.ghost, this.parts.host, [head], this.texts?.name(to.pitch, to.drums) ?? "", "pen")
    else this.clear()
  }

  private write(score: SongScore, trackId: string, tick: number, pitch: number): void {
    const result = writeNote(score, trackId, tick, pitch)
    this.clear()
    if (result === "done") this.texts?.changed(tick)
    else this.texts?.refused(result)
  }

  /** `true`: Der Klick gehörte einem Zug oder dem Stift. */
  click(e: { clientX: number; clientY: number; altKey: boolean }): boolean {
    if (this.spent) {
      this.spent = false
      return true
    }
    if (!useSheetTool.getState().pen) return false
    const [x, y] = this.at(e), to = penTarget(this.view, x, y, e.altKey)
    if (to) this.write(to.score, to.trackId, to.tick, to.pitch)
    return to !== null
  }

  /** Setzt eine Note am Abspielstrich. */
  enter(): void {
    const { score } = this.view.paper, to = score && targetAtCursor(score)
    if (score && to) this.write(score, to.trackId, to.tick, to.pitch)
  }
}
