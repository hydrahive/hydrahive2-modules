// Steuert die Zeitachse außerhalb von React: Ausschnitt, Zeichnen, Abspielstrich, Mitlaufen und Lineal. So kostet ein Bild
// beim Rollen nur das Zeichnen selbst.
import type { Loop } from "../../engine/timeline"
import { recall, remember } from "../memory"
import { selected } from "../selection"
import { BlockTool, type Preview } from "./blockTool"
import { LOADING } from "./clipWaves"
import type { ClipLook } from "./drawClip"
import { drawBlocks, drawHead, drawLanes, type Picture } from "./draw"
import { drawGhosts, ghostAt, NO_GHOSTS, type Ghosts } from "./ghosts"
import { barBeat, barEnd, SNAP_MODES, snapCell, snapStep, snapTick, stepTick, type SnapMode } from "./grid"
import { HEAD_HEIGHT } from "./layout"
import { readPalette, type Palette } from "./palette"
import { RecordingArea } from "./recordingArea"
import type { Scene } from "./scene"
import { SectionTool } from "./sectionTool"
import { StripTool } from "./stripTool"
import { surface } from "./surface"
import { clampView, contentWidth, fitScale, fitView, followView, tickToX, xToTick, zoomAt, type View } from "./view"

/** Was die Zeitachse von der Wiedergabe braucht. Alle Stellen sind Song-Ticks. */
export interface TimelinePlayer {
  state: "stopped" | "counting" | "playing"
  loop: Loop | null
  /** Wird beim Abspielen in jedem Bild gelesen, sonst zehnmal je Sekunde */
  position(): number
  seek(tick: number): void
  setLoop(loop: Loop | null): void
}

export interface TimelineElements {
  head: HTMLCanvasElement
  ruler: HTMLElement
  /** Fläche so hoch wie alle Zeilen, das Canvas darin deckt nur den sichtbaren Teil */
  box: HTMLElement
  lanes: HTMLCanvasElement
  bar: HTMLElement
  barContent: HTMLElement
  /** Abspielstrich im Lineal und in den Zeilen */
  cursors: HTMLElement[]
  /** Roter Bereich der Mikrofon-Aufnahme */
  recording: HTMLElement
}

/** Zeichenfläche unter der Zeitachse mit demselben Ausschnitt und Abspielstrich (Automation) */
export interface Follower {
  /** Hier wird gerade gezogen. */
  readonly active: boolean
  readonly cursor: HTMLElement | null
  /** Nach jedem Bild der Zeitachse */
  paint(colors: Palette): void
}

/** `paused`: Der Nutzer hat beim Abspielen selbst gerollt. Der nächste Start läuft wieder mit. */
export type Follow = "on" | "off" | "paused"

export const ZOOM_STEP = 1.5
/** So viel wird über und unter dem sichtbaren Teil mitgezeichnet: Senkrecht rollt der Browser das fertige Bild. */
const MARGIN = 256
const DRAG_PX = 4
const IDLE_MS = 100
const NOTHING: ReadonlySet<string> = new Set()

export class TimelineController {
  view: View = { scale: 0, scroll: 0, width: 0 }
  /** Bis zum Ende des Songs oder des letzten Vorschlags, was weiter hinten liegt */
  scene: Scene | null = null
  /** Ohne Vorschläge */
  private own: Scene | null = null
  /** Bedienung der Blöcke */
  readonly blocks = new BlockTool(this)
  /** Bedienung der Abschnittsleiste */
  readonly sections = new SectionTool(this)
  /** Bedienung der Leisten für Akkorde, Tempo und Takt */
  readonly strips = new StripTool(this)
  private readonly recording = new RecordingArea()
  private follower: Follower | null = null
  private ghosts = NO_GHOSTS
  /** Das Ende der Vorschläge hat sich geändert, die Zeitachse noch nicht. */
  private late = false
  private onGhost: (id: string) => void = () => {}
  private snap: SnapMode = SNAP_MODES.find((m) => m === recall("snap")) ?? "auto"
  private penOn = false
  private follow: Follow = "on"
  private speak: (bar: number, beat: number) => string = (bar, beat) => `${bar}.${beat}`
  private kindName: Picture["kindName"] = (kind) => kind
  private look: ClipLook = { wave: () => LOADING, text: () => "", tempo: () => "" }
  private spoken = ""
  private el: TimelineElements | null = null
  private player: TimelinePlayer | null = null
  private colors: Palette | null = null
  private listeners = new Set<() => void>()
  private frame = 0
  private playFrame = 0
  private idle: ReturnType<typeof setInterval> | undefined
  private slab = { top: 0, height: 0 }
  private barLeft = 0
  /** Fertiges Bild der Zeilen ohne die Kopien, die gerade gezogen werden, und wofür es gilt */
  private still: { canvas: HTMLCanvasElement; basis: unknown[] } | null = null
  private drag: { x: number; tick: number; moved: boolean; loop: Loop | null } | null = null

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  getFollow = (): Follow => this.follow
  getSnap = (): SnapMode => this.snap

  setSnap(mode: SnapMode): void {
    this.snap = mode
    remember("snap", mode)
    this.listeners.forEach((l) => l())
  }

  /** Nächster Rasterpunkt und der Abstand der Punkte dort, in ganzen Ticks */
  snapAt(at: number): { tick: number; step: number } {
    const tick = Math.max(0, at)
    if (!this.scene) return { tick: Math.round(tick), step: 1 }
    const { bars } = this.scene
    return {
      tick: Math.round(snapTick(bars, tick, this.view.scale, this.snap)),
      step: Math.max(1, Math.round(snapStep(bars, tick, this.view.scale, this.snap))),
    }
  }

  /** Rasterfeld um eine Stelle, mit `whole` der ganze Takt */
  cellAt(at: number, whole = false): { from: number; to: number } {
    const tick = Math.max(0, at)
    if (!this.scene) return { from: tick, to: tick }
    const { from, to } = snapCell(this.scene.bars, tick, this.view.scale, whole ? "bar" : this.snap)
    return { from: Math.round(from), to: Math.round(to) }
  }

  /** Stift: Ziehen auf freier Fläche malt einen Block statt des Auswahlrahmens. */
  get pen(): boolean {
    return this.penOn
  }
  getPen = (): boolean => this.penOn
  setPen(on: boolean): void {
    if (this.penOn === on) return
    this.penOn = on
    this.setCursor("")
    this.listeners.forEach((l) => l())
  }

  setCursor(cursor: string): void {
    if (this.el && this.el.box.style.cursor !== cursor) this.el.box.style.cursor = cursor
  }

  /** Verbindet mit der Seite. Liefert das Trennen. */
  attach(el: TimelineElements): () => void {
    this.el = el
    this.colors = readPalette(el.box)
    const size = new ResizeObserver(() => this.resize())
    size.observe(el.box)
    const theme = new MutationObserver(() => {
      this.colors = readPalette(el.box)
      this.invalidate()
    })
    theme.observe(document.documentElement, { attributes: true })
    const rolled = (e: Event) => {
      if (e.target === el.bar) this.barScrolled()
      else if (!this.covers()) this.invalidate()
    }
    const resized = () => this.resize()
    window.addEventListener("scroll", rolled, { capture: true, passive: true })
    window.addEventListener("resize", resized)
    this.resize()
    this.watch()
    return () => {
      size.disconnect()
      theme.disconnect()
      window.removeEventListener("scroll", rolled, { capture: true })
      window.removeEventListener("resize", resized)
      cancelAnimationFrame(this.frame)
      this.frame = 0
      this.el = null
      this.watch()
    }
  }

  setScene(scene: Scene): void {
    this.blocks.cancel()          // der Song hat sich unter der Hand geändert
    this.sections.cancel()
    this.strips.cancel()
    this.own = scene
    this.reach(scene)
    this.invalidate()
  }

  private reach(scene: Scene): void {
    const end = Math.max(scene.end, barEnd(scene.bars, this.ghosts.end))
    const fitted = this.fitted()
    this.late = false
    this.scene = end > scene.end ? { ...scene, end } : scene
    this.view = fitted ? fitView(this.view, end) : clampView(this.view, end)
  }

  setPlayer(player: TimelinePlayer | null): void {
    const before = this.player
    this.player = player
    if (before?.state !== "playing" && player?.state === "playing" && this.follow === "paused") this.setFollow("on")
    if (before?.loop !== player?.loop) this.invalidate()
    this.watch()
  }

  setFollower(follower: Follower | null): void {
    this.follower = follower
    this.invalidate()
  }
  /** Offene Vorschläge, blass über den Blöcken. `onPick`: Einer wurde angeklickt. */
  setGhosts(ghosts: Ghosts, onPick: (id: string) => void): void {
    if (ghosts.end !== this.ghosts.end) this.late = true
    this.ghosts = ghosts
    this.onGhost = onPick
    this.invalidate()
  }
  overGhost = (x: number, y: number): boolean => ghostAt(this.ghosts, this.view, x, y) !== null
  pickGhost(x: number, y: number): boolean {
    const id = ghostAt(this.ghosts, this.view, x, y)
    if (id !== null) this.onGhost(id)
    return id !== null
  }
  /** Lage der Zeitachse im Fenster. `null`, solange sie nicht zu sehen ist */
  place(): { left: number; width: number } | null {
    return this.el && { left: this.el.box.getBoundingClientRect().left, width: this.el.box.clientWidth }
  }

  /** Beschreibt eine Stelle für Vorleser. */
  setSpeak(speak: (bar: number, beat: number) => string): void {
    this.speak = speak
    this.placeCursor()
  }

  setKindName(kindName: Picture["kindName"]): void {
    this.kindName = kindName
    this.invalidate()
  }

  /** Wellenformen und ihre Meldungen */
  setLook(look: ClipLook): void {
    this.look = look
    this.still = null
    this.invalidate()
  }
  /** Länge einer Datei in Sekunden, sobald sie geladen ist */
  durationOf = (source: string): number | undefined => { const w = this.look.wave(source); return w.state === "ready" ? w.wave.duration : undefined }

  // --- Ausschnitt ---

  /** Vergrößert um die Stelle `x`, ohne Angabe um den Abspielstrich oder die Mitte. */
  zoom(factor: number, x?: number): void {
    if (!this.scene) return
    const cursor = this.player ? tickToX(this.view, this.player.position()) : -1
    const at = x ?? (cursor >= 0 && cursor <= this.view.width ? cursor : this.view.width / 2)
    this.show(zoomAt(this.view, factor, at, this.scene.end))
  }

  /** Zeigt den ganzen Song. */
  fit(): void {
    if (this.scene) this.show(fitView(this.view, this.scene.end))
  }

  /** Vom Nutzer gerollt: Das Mitlaufen hält beim Abspielen an. */
  scrollBy(dx: number): void {
    if (!this.scene) return
    const next = clampView({ ...this.view, scroll: this.view.scroll + dx }, this.end())
    if (next.scroll === this.view.scroll) return
    if (this.follow === "on" && this.player?.state === "playing") this.setFollow("paused")
    this.show(next)
  }

  /** Stelle zum Teilen: der Abspielstrich, beim Abspielen auf das Raster gerückt */
  splitTick(): number {
    const tick = this.player?.position() ?? 0
    return this.player?.state === "playing" ? this.snapAt(tick).tick : Math.round(tick)
  }

  toggleFollow(): void {
    this.setFollow(this.follow === "on" ? "off" : "on")
  }

  // --- Lineal ---

  rulerDown(x: number, free: boolean): void {
    if (this.player) this.drag = { x, tick: this.tickAt(x, free), moved: false, loop: null }
  }

  rulerMove(x: number, free: boolean): void {
    const { drag, view } = this
    if (!drag || (!drag.moved && Math.abs(x - drag.x) < DRAG_PX)) return
    drag.moved = true
    // Über den Rand hinausgezogen: Der Ausschnitt geht mit
    if (x < 0) this.scrollBy(x)
    else if (x > view.width) this.scrollBy(x - view.width)
    const tick = this.tickAt(Math.min(Math.max(0, x), view.width), free)
    drag.loop = tick === drag.tick ? null : { from: Math.min(tick, drag.tick), to: Math.max(tick, drag.tick) }
    this.invalidate()
  }

  rulerUp(): void {
    const { drag, player } = this
    this.drag = null
    if (!drag || !player) return
    if (!drag.moved) this.seek(drag.tick)
    else if (drag.loop) player.setLoop(drag.loop)
    this.invalidate()
  }

  rulerCancel(): void {
    this.drag = null
    this.invalidate()
  }

  clearLoop(): void {
    this.player?.setLoop(null)
  }

  /** Springt eine Rasterlinie oder einen Takt weiter und holt die Stelle ins Bild. */
  step(direction: 1 | -1, whole: boolean): void {
    if (this.player && this.scene) this.reveal(stepTick(this.scene.bars, this.player.position(), this.view.scale, direction, whole))
  }

  jump(to: "start" | "end"): void {
    if (this.player && this.scene) this.reveal(to === "start" ? 0 : this.scene.end)
  }

  // --- Innen ---

  private tickAt(x: number, free: boolean): number {
    if (!this.scene) return 0
    const tick = xToTick(this.view, x)
    return Math.min(this.scene.end, Math.round(free ? tick : this.snapAt(tick).tick))
  }

  private seek(tick: number): void {
    this.player?.seek(tick)
    this.placeCursor()
  }

  private reveal(target: number): void {
    if (!this.scene) return
    const tick = Math.min(Math.round(target), this.scene.end)
    this.seek(tick)
    this.show(followView(this.view, tick, this.scene.end))
  }

  private setFollow(follow: Follow): void {
    if (this.follow === follow) return
    this.follow = follow
    this.listeners.forEach((l) => l())
  }

  /** Beim Ziehen über das Songende hinaus wächst die Zeitachse mit. */
  private end(): number {
    return Math.max(this.scene?.end ?? 1, this.blocks.preview?.scene.end ?? 0)
  }

  private fitted(): boolean {
    return !this.scene || this.view.scale <= fitScale(this.view.width, this.scene.end) * (1 + 1e-9)
  }

  private show(view: View): void {
    if (view === this.view) return
    this.view = view
    this.invalidate()
  }

  private resize(): void {
    if (!this.el) return
    const width = this.el.box.clientWidth
    if (width !== this.view.width) {
      const fitted = this.fitted()
      const view = { ...this.view, width }
      const end = this.scene?.end ?? 1
      this.view = fitted ? fitView(view, end) : clampView(view, end)
    }
    this.invalidate()
  }

  private barScrolled(): void {
    const left = this.el?.bar.scrollLeft ?? 0
    // Selbst gesetzte Werte melden sich ebenfalls, der Browser rundet sie
    if (Math.abs(left - this.barLeft) < 1) return
    this.barLeft = left
    this.scrollBy(left - this.view.scroll)
  }

  /** Sichtbarer Teil der Zeilen im Fenster */
  private visible(): { top: number; bottom: number; total: number } {
    const rect = this.el!.box.getBoundingClientRect()
    return { top: Math.max(0, -rect.top), bottom: Math.min(rect.height, window.innerHeight - rect.top), total: rect.height }
  }

  private covers(): boolean {
    if (!this.el) return true
    const { top, bottom } = this.visible()
    return bottom <= top || (top >= this.slab.top && bottom <= this.slab.top + this.slab.height)
  }

  invalidate(): void {
    if (!this.el || this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      this.paint()
    })
  }

  /** Unter einem gedrückten Zeiger bleibt die Zeitachse, wie sie ist: Sonst spränge weg, was gerade gezogen wird. */
  private catchUp(): void {
    const held = this.drag || this.blocks.pressed || this.sections.pressed || this.strips.pressed || this.follower?.active
    if (this.late && this.own && !held) this.reach(this.own)
  }

  private paint(): void {
    this.catchUp()
    const { el, scene, colors } = this
    if (!el || !scene || !colors || this.view.width < 1) return
    const { preview } = this.blocks
    const end = this.end()
    const view = clampView(this.view, end)
    this.view = view
    const { top, total } = this.visible()
    const height = Math.ceil(Math.min(total, window.innerHeight + 2 * MARGIN))
    this.slab = { top: Math.round(Math.min(Math.max(0, top - MARGIN), Math.max(0, total - height))), height }
    const loop = this.drag?.moved ? this.drag.loop : this.player?.loop ?? null
    const picture = { scene: preview?.scene ?? scene, view, colors, loop, selected: preview?.ids ?? selected(), area: this.blocks.area, look: this.look, kindName: this.kindName }
    const head = surface(el.head, view.width, HEAD_HEIGHT)
    const marks = this.sections.preview
    if (head) drawHead(head, marks ? { ...picture, scene: { ...scene, sections: [...marks] } } : picture)
    this.strips.paint(colors)
    const lanes = surface(el.lanes, view.width, height)
    if (lanes && preview?.copies) this.drawCopies(lanes, { ...picture, scene, selected: NOTHING }, preview, height)
    else {
      this.still = null
      if (lanes) {
        drawLanes(lanes, picture, this.slab.top, height)
        drawGhosts(lanes, this.ghosts, view, colors, this.slab.top, height)
      }
    }
    el.lanes.style.transform = `translateY(${this.slab.top}px)`
    const content = `${contentWidth(view, end)}px`
    if (el.barContent.style.width !== content) el.barContent.style.width = content
    if (Math.abs(this.barLeft - view.scroll) >= 0.5) {
      el.bar.scrollLeft = view.scroll
      this.barLeft = el.bar.scrollLeft
    }
    this.placeCursor()
    this.follower?.paint(colors)
    if (this.blocks.pull()) this.invalidate()
  }

  /** Beim Kopieren bleibt alles Vorhandene stehen: einmal zeichnen, dann nur noch die Kopien darüberlegen. */
  private drawCopies(ctx: CanvasRenderingContext2D, rest: Picture, { scene, ids }: Preview, height: number): void {
    const { top } = this.slab
    const { view } = rest
    const basis = [rest.scene, this.ghosts, rest.colors, rest.loop, view.scale, view.scroll, view.width, top, ctx.canvas.width, ctx.canvas.height]
    let still = this.still
    if (!still || still.basis.some((v, i) => v !== basis[i])) {
      still = { canvas: still?.canvas ?? document.createElement("canvas"), basis }
      const base = surface(still.canvas, view.width, height)
      if (!base) return
      drawLanes(base, rest, top, height)
      drawGhosts(base, this.ghosts, view, rest.colors, top, height)
      this.still = still
    }
    ctx.clearRect(0, 0, view.width, height)
    ctx.drawImage(still.canvas, 0, 0, view.width, height)
    drawBlocks(ctx, { scene, view, selected: ids, look: this.look }, top, height, ids)
  }

  /** Beim Abspielen je Bild, sonst gemütlich: Auch die Transportleiste kann im Stand springen. */
  private watch(): void {
    cancelAnimationFrame(this.playFrame)
    clearInterval(this.idle)
    this.placeCursor()
    if (!this.el || !this.player) return
    if (this.player.state !== "playing") {
      this.idle = setInterval(() => this.placeCursor(), IDLE_MS)
      return
    }
    const run = () => {
      this.playFrame = requestAnimationFrame(run)
      if (this.follow === "on" && this.scene && this.player && !this.drag && !this.blocks.active && !this.sections.active && !this.strips.active && !this.follower?.active) {
        const next = followView(this.view, this.player.position(), this.scene.end)
        if (next !== this.view) {
          this.view = next
          return this.paint()
        }
      }
      this.placeCursor()
    }
    this.playFrame = requestAnimationFrame(run)
  }

  private placeCursor(): void {
    const { el, player, scene, view } = this
    if (!el || !scene) return
    const tick = player?.position() ?? 0
    const cursors = this.follower?.cursor ? [...el.cursors, this.follower.cursor] : el.cursors
    for (const cursor of cursors) {
      cursor.style.visibility = player ? "visible" : "hidden"
      cursor.style.transform = `translateX(${tickToX(view, tick).toFixed(2)}px)`
    }
    this.recording.place(el.recording, scene, view, tick)
    // Vorleser: im Lauf nicht jede Zählzeit ansagen
    if (player?.state === "playing") return
    const { bar, beat } = barBeat(scene.bars, tick)
    const spoken = this.speak(bar, beat)
    if (spoken === this.spoken) return
    this.spoken = spoken
    el.ruler.setAttribute("aria-valuetext", spoken)
    el.ruler.setAttribute("aria-valuenow", String(bar))
  }
}
