// Steuert die Pianorolle außerhalb von React: Ausschnitt, Zeichnen, Abspielstrich und Mitlaufen, wie timeline/controller.ts.
import type { Note } from "../../types"
import { recall, remember } from "../memory"
import { SNAP_MODES, snapCell, type SnapMode } from "../timeline/grid"
import { readPalette, type Palette } from "../timeline/palette"
import { surface } from "../timeline/surface"
import { clampView, contentWidth, fitView, followView, tickToX, xToTick, zoomAt, type View } from "../timeline/view"
import { drawRoll, KEYS_WIDTH, RULER } from "./drawRoll"
import type { GhostLayer } from "./harmony/ghosts"
import { NO_HARMONY, type Harmony } from "./harmony/harmonyStore"
import { useRuleMarks } from "../logical/logicalStore"
import { chosenNotes, clearNotes, useNoteSelection } from "./noteSelection"
import { noteOrder, PITCHES, type Roll } from "./roll"
import { RollTool, type RollHost, type RollToolName } from "./rollTool"

export interface PianoElements {
  box: HTMLElement
  canvas: HTMLCanvasElement
  cursor: HTMLElement
  /** Rollleisten samt Inhalt, der ihre Länge vorgibt */
  across: HTMLElement
  down: HTMLElement
}
/** Alle Stellen sind Song-Ticks. */
export interface PianoPlayer {
  playing: boolean
  position(): number
  seek(tick: number): void
}

/** Leiste unter den Noten: gleicher Ausschnitt, gleicher Abspielstrich */
export interface PianoLane {
  /** Es wird gerade gezeichnet. */
  readonly active: boolean
  readonly cursor: HTMLElement | null
  paint(): void
  /** Bricht das Zeichnen ab. */
  cancel(): void
}

/** Schritt-Eingabe: Schreibstelle und Breite eines Schritts in Ticks, dazu die gesammelten Tonhöhen */
export interface StepMark {
  tick: number
  length: number
  keys: readonly number[]
}

const ROW_MIN = 5
const ROW_MAX = 32
const ROW_START = 13
const IDLE_MS = 100
/** Ohne Raster ist ein Feld ein Sechzehntel breit. */
const FREE_CELL = 120

export class PianoController implements RollHost {
  view: View = { scale: 0, scroll: 0, width: 0 }
  height = 0
  row = ROW_START
  top = 0
  roll: Roll | null = null
  readonly tool = new RollTool(this)
  sound: RollHost["sound"] = () => undefined
  lane: PianoLane | null = null
  harmony: Harmony = NO_HARMONY
  private ghosts: readonly GhostLayer[] = []
  private write: StepMark | null = null
  private snap: SnapMode = SNAP_MODES.find((m) => m === recall("piano-snap")) ?? "auto"
  toolName: RollToolName = "select"
  private hoverPitch = -1
  private el: PianoElements | null = null
  private colors: Palette | null = null
  private player: PianoPlayer | null = null
  /** Beim Abspielen selbst gerollt: Bis zum nächsten Start läuft nichts mehr mit. */
  private paused = false
  /** Der ganze Block ist eingepasst. Ändert sich die Größe, etwa weil die Leiste aufklappt, wird neu eingepasst. */
  private fitted = false
  private frame = 0
  private playFrame = 0
  private idle: ReturnType<typeof setInterval> | undefined
  private bars = { left: 0, top: 0 }
  private listeners = new Set<() => void>()

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  getSnap = (): SnapMode => this.snap
  setSnap(mode: SnapMode): void {
    this.snap = mode
    remember("piano-snap", mode)
    this.listeners.forEach((l) => l())
  }
  getTool = (): RollToolName => this.toolName
  setTool(name: RollToolName): void {
    this.tool.cancel()
    this.tool.leave()
    this.toolName = name
    this.setCursor("")
    this.listeners.forEach((l) => l())
  }
  /** Der Stift ist ein Werkzeug wie die anderen. Ausgeschaltet gilt wieder „Auswählen“, gleich welches gerade dran war. */
  get pen(): boolean {
    return this.toolName === "pen"
  }
  getPen = (): boolean => this.pen
  setPen(on: boolean): void {
    this.setTool(on ? "pen" : "select")
  }

  setCursor(cursor: string): void {
    if (this.el && this.el.box.style.cursor !== cursor) this.el.box.style.cursor = cursor
  }

  attach(el: PianoElements): () => void {
    this.el = el
    this.colors = readPalette(el.box)
    const size = new ResizeObserver(() => this.resize())
    size.observe(el.box)
    const theme = new MutationObserver(() => {
      this.colors = readPalette(el.box)
      this.invalidate()
    })
    theme.observe(document.documentElement, { attributes: true })
    const rolled = () => this.barsMoved()
    el.across.addEventListener("scroll", rolled, { passive: true })
    el.down.addEventListener("scroll", rolled, { passive: true })
    this.resize()
    this.watch()
    return () => {
      size.disconnect()
      theme.disconnect()
      el.across.removeEventListener("scroll", rolled)
      el.down.removeEventListener("scroll", rolled)
      cancelAnimationFrame(this.frame)
      this.frame = 0
      this.tool.cancel()
      this.el = null
      this.watch()
    }
  }

  setRoll(roll: Roll): void {
    if (this.roll?.pattern !== roll.pattern) this.tool.cancel()          // der Song hat sich unter der Hand geändert
    // Noten eines Blocks, den man nicht mehr sieht, dürfen nicht ausgewählt bleiben: Entf träfe sie sonst.
    if (useNoteSelection.getState().patternId !== roll.part.pattern_id) clearNotes()
    const other = this.roll?.part.id !== roll.part.id
    this.roll = roll
    if (other) this.fit()
    this.clamp()
  }

  setHarmony(harmony: Harmony, ghosts: readonly GhostLayer[]): void {
    this.harmony = harmony
    this.ghosts = ghosts
    this.invalidate()
  }

  /** `null`: Die Schritt-Eingabe ist aus. Die Schreibstelle bleibt im Bild. */
  setWrite(mark: StepMark | null): void {
    const moved = mark !== null && mark.tick !== this.write?.tick
    this.write = mark
    if (moved) {
      const [left, right] = [tickToX(this.view, mark.tick), tickToX(this.view, mark.tick + mark.length)]
      if (left < 0) this.view = { ...this.view, scroll: this.view.scroll + left }
      else if (right > this.view.width) this.view = { ...this.view, scroll: this.view.scroll + Math.min(left, right - this.view.width) }
      this.clamp()
    }
    this.invalidate()
  }

  setPlayer(player: PianoPlayer): void {
    if (player.playing && !this.player?.playing) this.paused = false
    this.player = player
    this.watch()
  }

  // --- Ausschnitt ---

  pitchAt(y: number): number {
    return PITCHES - 1 - Math.floor((y + this.top) / this.row)
  }

  cellAt(tick: number): { from: number; to: number } {
    if (this.snap === "off" || !this.roll) return { from: Math.round(tick), to: Math.round(tick) + FREE_CELL }
    const { from, to } = snapCell(this.roll.bars, tick, this.view.scale, this.snap)
    return { from: Math.max(0, Math.round(from)), to: Math.round(to) }
  }

  /** Das ganze Pattern, senkrecht um seine Noten. Liegen sie weit auseinander, werden die Tasten niedriger. */
  fit(): void {
    const { roll } = this
    if (!roll || this.view.width < 1) return
    this.view = fitView(this.view, roll.end)
    const { low, high, notes } = noteOrder(roll.pattern)
    const middle = notes.length > 0 ? (low + high) / 2 : roll.track.instrument.drums ? 42 : 60
    if (notes.length > 0) this.row = Math.min(ROW_START, Math.max(ROW_MIN, this.height / (high - low + 3)))
    this.top = (PITCHES - 0.5 - middle) * this.row - this.height / 2
    this.clamp()
    this.fitted = true
  }

  zoom(factor: number, x = this.view.width / 2): void {
    if (!this.roll) return
    this.fitted = false
    this.view = zoomAt(this.view, factor, x, this.roll.end)
    this.invalidate()
  }

  /** Höhe der Tasten, die Tonhöhe bei `y` bleibt stehen. */
  zoomRows(factor: number, y = this.height / 2): void {
    this.fitted = false
    const row = Math.min(ROW_MAX, Math.max(ROW_MIN, this.row * factor))
    this.top = ((this.top + y) / this.row) * row - y
    this.row = row
    this.clamp()
  }

  panBy(dx: number, dy: number): boolean {
    const [left, top] = [this.view.scroll, this.top]
    this.view = { ...this.view, scroll: left + dx }
    this.top += dy
    this.clamp()
    if (this.view.scroll !== left && this.player?.playing) this.paused = true
    const moved = this.view.scroll !== left || this.top !== top
    if (moved) this.fitted = false
    return moved
  }

  /** Rollt nur so weit, dass die Note zu sehen ist. */
  reveal([tick, length, pitch]: Note): void {
    const { view, height, row } = this
    const y = (PITCHES - 1 - pitch) * row - this.top
    if (y < 0) this.top += y
    else if (y + row > height) this.top += y + row - height
    const [left, right] = [tickToX(view, tick), tickToX(view, tick + length)]
    if (left < 0 || left >= view.width) this.view = { ...view, scroll: view.scroll + left }
    else if (right > view.width) this.view = { ...view, scroll: view.scroll + Math.min(left, right - view.width) }
    this.clamp()
  }

  // --- Lineal und Klaviatur ---

  /** Springt im Song an diese Stelle, in dem Durchlauf, der gerade klingt. */
  seekTo(x: number): void {
    const { roll, player } = this
    if (!roll || !player) return
    const { part, pattern, origin } = roll
    // Ein Pattern ohne Block hat im Song keine Stelle. Im Stillstand dient der Strich nur zum Einfügen und Teilen.
    if (roll.loose && player.playing) return
    const now = player.position() - origin
    const inside = now + origin >= part.tick_start && now + origin < part.tick_start + part.length
    const round = inside ? Math.floor(now / pattern.length) : 0
    const tick = origin + round * pattern.length + Math.min(xToTick(this.view, x), pattern.length - 1)
    player.seek(Math.round(Math.min(Math.max(tick, part.tick_start), part.tick_start + part.length - 1)))
    this.placeCursor()
  }

  hover(pitch: number): void {
    if (pitch < 0) this.tool.leave()
    if (pitch === this.hoverPitch) return
    this.hoverPitch = pitch
    this.invalidate()
  }

  invalidate(): void {
    if (!this.el || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.paint()
    })
  }

  // --- Innen ---

  private clamp(): void {
    this.top = Math.min(Math.max(0, this.top), Math.max(0, PITCHES * this.row - this.height))
    if (this.roll) this.view = clampView(this.view, this.roll.end)
    this.invalidate()
  }

  private resize(): void {
    if (!this.el) return
    const width = Math.max(0, this.el.box.clientWidth - KEYS_WIDTH)
    const height = Math.max(0, this.el.box.clientHeight - RULER)
    const first = this.view.width < 1 || this.height < 1
    const middle = this.top + this.height / 2
    this.view = { ...this.view, width }
    this.height = height
    if (first || (this.fitted && !this.tool.active)) this.fit()
    else this.top = middle - height / 2
    this.clamp()
  }

  private barsMoved(): void {
    const { across, down } = this.el!
    // Selbst gesetzte Werte melden sich ebenfalls, der Browser rundet sie
    const dx = Math.abs(across.scrollLeft - this.bars.left) < 1 ? 0 : across.scrollLeft - this.view.scroll
    const dy = Math.abs(down.scrollTop - this.bars.top) < 1 ? 0 : down.scrollTop - this.top
    if (dx !== 0 || dy !== 0) this.panBy(dx, dy)
  }

  private paint(): void {
    const { el, roll, colors, view, row, top, height } = this
    if (!el || !roll || !colors || view.width < 1 || height < 1) return
    const ctx = surface(el.canvas, KEYS_WIDTH + view.width, RULER + height)
    if (ctx) drawRoll(ctx, { roll, view, row, top, height, colors, chosen: chosenNotes(), marks: useRuleMarks.getState().marks, area: this.tool.area, draft: this.tool.draft, preview: this.tool.preview, cut: this.tool.cut, hover: this.hoverPitch, scale: this.harmony.shown, ghosts: this.ghosts, write: this.write })
    const inner = (bar: HTMLElement) => (bar.firstElementChild as HTMLElement).style
    const [wide, tall] = [`${contentWidth(view, roll.end)}px`, `${PITCHES * row + RULER}px`]
    if (inner(el.across).width !== wide) inner(el.across).width = wide
    if (inner(el.down).height !== tall) inner(el.down).height = tall
    el.across.scrollLeft = view.scroll
    el.down.scrollTop = top
    this.bars = { left: el.across.scrollLeft, top: el.down.scrollTop }
    this.lane?.paint()
    this.placeCursor()
    if (this.tool.pull()) this.invalidate()
  }

  private watch(): void {
    cancelAnimationFrame(this.playFrame)
    clearInterval(this.idle)
    this.placeCursor()
    if (!this.el || !this.player) return
    if (!this.player.playing) {
      this.idle = setInterval(() => this.placeCursor(), IDLE_MS)
      return
    }
    const run = () => {
      this.playFrame = requestAnimationFrame(run)
      const tick = this.playTick()
      if (tick !== null && this.roll && !this.paused && !this.tool.active && !this.lane?.active) {
        const next = followView(this.view, tick, this.roll.end)
        if (next !== this.view) {
          this.view = next
          return this.paint()
        }
      }
      this.placeCursor()
    }
    this.playFrame = requestAnimationFrame(run)
  }

  /** Abspielstelle im Pattern, `null` außerhalb des Blocks */
  playTick(): number | null {
    const { roll, player } = this
    if (!roll || !player) return null
    const { part, pattern, origin } = roll
    const now = player.position()
    if (roll.loose && player.playing) return null
    return now < part.tick_start || now >= part.tick_start + part.length ? null : (now - origin) % pattern.length
  }

  private placeCursor(): void {
    if (!this.el) return
    const tick = this.playTick()
    const x = tick === null ? -1 : tickToX(this.view, tick)
    for (const cursor of [this.el.cursor, this.lane?.cursor]) {
      if (!cursor) continue
      cursor.style.visibility = x >= 0 && x <= this.view.width ? "visible" : "hidden"
      cursor.style.transform = `translateX(${(KEYS_WIDTH + x).toFixed(2)}px)`
    }
  }
}
