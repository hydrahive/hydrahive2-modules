// Maus auf Blöcken und Audio-Clips: Klick, Auswahlrahmen und Ziehen. Läuft außerhalb von React, damit ein Bild nur das Zeichnen kostet.
// Mit dem Stift malt das Ziehen auf freier Fläche einen neuen Block, Blöcke selbst lassen sich weiter anfassen.
// Beim Ziehen zeigt die Zeitachse eine Vorschau, der Song ändert sich erst beim Loslassen.
import { chosenClips, copyClips, LEAST_S, moveClips, setClipTempo, setFade, trimEnd, trimStart, type DurationOf } from "../../edit/clips"
import { tempoForEnd } from "../../edit/clipTempo"
import { EditError } from "../../edit/errors"
import { paintPart, type Stroke } from "../../edit/paint"
import { copyParts, moveParts, resizeEnd, resizeStart } from "../../edit/parts"
import { addedBlocks, editParts } from "../blockActions"
import { folded } from "../folds"
import { openEditor } from "../openEditor"
import { select, selected } from "../selection"
import { useStudio } from "../store"
import type { Song } from "../../types"
import { blocksIn, hitBlock, type Area, type Hit } from "./hit"
import { ROW_HEIGHT, ROW_PITCH } from "./layout"
import { buildScene, type Scene } from "./scene"
import { xToTick, type View } from "./view"

/** Was das Werkzeug von der Zeitachse braucht */
export interface BlockHost {
  readonly view: View
  readonly scene: Scene | null
  /** Nächster Rasterpunkt und der Abstand der Punkte dort */
  snapAt(tick: number): { tick: number; step: number }
  /** Rasterfeld um eine Stelle, mit `whole` der ganze Takt */
  cellAt(tick: number, whole?: boolean): { from: number; to: number }
  /** Der Stift ist gewählt. */
  readonly pen: boolean
  /** Länge einer Audiodatei, sobald sie bekannt ist */
  durationOf: DurationOf
  scrollBy(dx: number): void
  invalidate(): void
  setCursor(cursor: string): void
  /** Liegt hier ein Vorschlag? Blöcke gehen vor. */
  overGhost(x: number, y: number): boolean
  /** Zeigt den Vorschlag an dieser Stelle. `false`: Hier liegt keiner. */
  pickGhost(x: number, y: number): boolean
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
  /** ID der Spur, auf die der Stift malt */
  paint: string | null
  /** Einmal gedehnt bleibt gedehnt */
  stretch?: boolean
}

/** Was beim Loslassen geschieht */
interface Plan {
  kind: "move" | "copy" | "ghost" | "start" | "end" | "stretch" | "fadeIn" | "fadeOut"
  ticks: number
  /** Derselbe Weg für Audio-Clips, bei einer Blende ihre Länge, beim Dehnen die Songstelle des neuen Endes */
  seconds: number
  /** Der angefasste Block */
  id: string
  tracks: number
  /** `tracks` zählt Audiospuren und gilt nur für Clips, sonst nur für Blöcke. */
  audio: boolean
  least: number
}

export interface Preview {
  scene: Scene
  /** Blöcke, die gerade gezogen werden */
  ids: ReadonlySet<string>
  /** Es entstehen Kopien, alle vorhandenen Blöcke bleiben, wo sie sind. */
  copies: boolean
}

const DRAG_PX = 4
/** Ohne Raster bleibt ein Block mindestens ein Vierundsechzigstel lang, sonst fände man ihn nicht wieder. */
const LEAST = 30
/** Ein Audio-Clip bleibt beim Ziehen im Raster mindestens so lang, in Sekunden. */
const LEAST_CLIP_S = 0.05
/** Neben der Zeitachse rollt sie von selbst, höchstens so viele Pixel je Bild. */
const PULL_MAX = 24
const PULL_SOFT = 4
const CURSORS: Record<Plan["kind"], string> = { move: "grabbing", copy: "copy", ghost: "alias", start: "ew-resize", end: "ew-resize", stretch: "ew-resize", fadeIn: "col-resize", fadeOut: "col-resize" }

function apply(song: Song, all: readonly string[], plan: Plan, ghost: boolean, durationOf: DurationOf): Song {
  const { kind, ticks, seconds, tracks, audio, least } = plan
  const clips = chosenClips(song, all).map((c) => c.id), chosen = new Set(clips)
  const ids = all.filter((id) => !chosen.has(id))
  const shortest = least > LEAST ? LEAST_CLIP_S : LEAST_S
  if (kind === "fadeIn") return setFade(song, clips, "fade_in", seconds)
  if (kind === "fadeOut") return setFade(song, clips, "fade_out", seconds)
  if (kind === "stretch") {
    const tempo = tempoForEnd(song, clips, plan.id, seconds)
    return tempo === null ? song : setClipTempo(song, clips, tempo)
  }
  if (kind === "start") return trimStart(resizeStart(song, ids, ticks, least), clips, seconds, shortest)
  if (kind === "end") return trimEnd(resizeEnd(song, ids, ticks, least), clips, seconds, durationOf, shortest)
  const [part, clip] = [{ ticks, tracks: audio ? 0 : tracks }, { seconds, tracks: audio ? tracks : 0 }]
  if (kind === "move") return moveClips(moveParts(song, ids, part), clips, clip)
  // Eine Kopie genau auf dem Original wäre unsichtbar und klänge doppelt. Bei gemischter Auswahl bewegt sich manchmal nur eine Art.
  const copied = moveParts(song, ids, part) === song ? song : copyParts(song, ids, part, ghost)
  return moveClips(song, clips, clip) === song ? copied : copyClips(copied, clips, clip)
}

export class BlockTool {
  area: Area | null = null
  preview: Preview | null = null
  private plan: Plan | null = null
  private stroke: Stroke | null = null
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
  get pressed(): boolean {
    return this.press !== null
  }

  down(x: number, y: number, held: Held): void {
    const { scene, view } = this.host
    if (!scene) return
    const hit = hitBlock(scene, view, x, y)
    // Mit Strg oder Umschalt zieht auch der Stift einen Auswahlrahmen auf.
    const pen = this.host.pen && !hit && !held.ctrl && !held.shift
    const paint = pen ? this.freeLane(y) : null
    if (pen && paint === null) return
    this.press = { x, y, tick: xToTick(view, x), hit, moved: false, before: selected(), paint }
    this.held = held
    // Sofort zeigen, was gemeint ist. Alles andere entscheidet sich beim Loslassen oder Ziehen.
    if (hit && !held.ctrl && !held.shift && !selected().has(hit.block.id)) select([hit.block.id])
  }

  move(x: number, y: number, held: Held): void {
    const { press } = this
    if (!press) return this.hover(x, y)
    if (!press.moved) {
      if (Math.hypot(x - press.x, y - press.y) < DRAG_PX) return
      press.moved = true
      if (press.hit && !selected().has(press.hit.block.id)) select([press.hit.block.id])
    }
    this.at = { x, y }
    this.hold(held)
  }

  /** Tasten wirken auch ohne Mausbewegung. */
  hold(held: Held): void {
    this.held = held
    const { press } = this
    if (!press?.moved) return
    if (press.paint !== null) this.draw(press, press.paint)
    else if (press.hit) this.show(press, press.hit)
    else this.frame(press)
    this.host.invalidate()          // hält auch das Rollen am Rand in Gang
  }

  /** Einmal je Bild: Steht der Zeiger neben der Zeitachse, geht der Ausschnitt mit. `true`: Es ging weiter. */
  pull(): boolean {
    if (!this.active) return false
    const { host, at } = this
    const over = at.x < 0 ? at.x : Math.max(0, at.x - host.view.width)
    const before = host.view.scroll
    if (over !== 0) host.scrollBy(Math.max(-PULL_MAX, Math.min(PULL_MAX, over / PULL_SOFT)))
    if (host.view.scroll === before) return false
    this.hold(this.held)
    return true
  }

  up(): void {
    const { press, plan, stroke } = this
    this.reset()
    if (!press) return
    if (press.paint !== null) return this.paint(press.paint, press.moved && stroke ? stroke : this.wholeBar(press.tick))
    if (!press.moved) return this.click(press)
    if (!plan) return
    const ids = [...selected()]
    const change = (song: Song) => apply(song, ids, plan, plan.kind === "ghost", this.host.durationOf)
    const { song } = useStudio.getState()
    // Nur Clips: Im Verlauf steht dann auch „Clip“.
    const clips = song !== null && chosenClips(song, ids).length === ids.length
    if (plan.kind === "fadeIn" || plan.kind === "fadeOut") editParts("clip_fade", change)
    else if (plan.kind === "stretch") editParts("clip_tempo", change)
    else if (clips && plan.kind === "move") editParts("clip_move", change)
    else if (clips && (plan.kind === "copy" || plan.kind === "ghost")) editParts("clip_copy", change, true)
    else if (clips) editParts("clip_trim", change)
    else if (plan.kind === "move") editParts("move", change)
    else if (plan.kind === "copy") editParts("copy", change, true)
    else if (plan.kind === "ghost") editParts("ghost", change, true)
    else editParts("resize", change)
  }

  /** Bricht das Ziehen ab. `false`: Es gab nichts abzubrechen. */
  cancel(): boolean {
    const { press } = this
    if (!press) return false
    this.reset()
    select(press.before)
    return true
  }

  /** Rechte Maustaste: Ein Block außerhalb der Auswahl wird zur Auswahl. */
  pick(x: number, y: number): void {
    const { scene, view } = this.host
    const hit = scene && hitBlock(scene, view, x, y)
    if (hit && !selected().has(hit.block.id)) select([hit.block.id])
  }

  /** Doppelklick: Ein Block öffnet seinen Editor, auf freier Fläche entsteht ein leerer über den ganzen Takt. */
  double(x: number, y: number): void {
    const { scene, view } = this.host
    const hit = scene && hitBlock(scene, view, x, y)
    if (hit) {
      select([hit.block.id])
      return hit.block.clip ? undefined : openEditor()
    }
    // Der erste Klick hat den Vorschlag schon gezeigt. Ein leerer Block darunter war nicht gemeint.
    if (!this.host.pen && this.host.overGhost(x, y)) return
    const lane = this.freeLane(y)
    if (scene && lane !== null) this.paint(lane, this.wholeBar(xToTick(view, x)))
  }

  private wholeBar(at: number): Stroke {
    return { at, ...this.host.cellAt(at, true) }
  }

  private paint(trackId: string, stroke: Stroke): void {
    editParts("paint", (song) => paintPart(song, trackId, stroke), true)
  }

  /** MIDI-Spur in dieser Höhe */
  private freeLane(y: number): string | null {
    const lane = this.host.scene?.lanes[Math.floor(y / ROW_PITCH)]
    return lane?.midi && y % ROW_PITCH < ROW_HEIGHT ? lane.id : null
  }

  /** Vorschau des Strichs. Er füllt ganze Rasterfelder, mit Alt gilt die genaue Stelle. */
  private draw(press: Press, trackId: string): void {
    const { song } = useStudio.getState()
    if (!song) return
    const { view } = this.host
    const tick = xToTick(view, Math.min(Math.max(0, this.at.x), view.width))
    const [a, b] = [Math.min(tick, press.tick), Math.max(tick, press.tick)]
    const from = this.held.alt ? Math.round(a) : this.host.cellAt(a).from
    const to = Math.max(from + LEAST, this.held.alt ? Math.round(b) : this.host.cellAt(b).to)
    if (this.stroke?.from === from && this.stroke.to === to) return
    this.stroke = { at: press.tick, from, to }
    try {
      const next = paintPart(song, trackId, this.stroke)
      this.preview = next === song ? null : { scene: buildScene(next, folded()), ids: new Set(addedBlocks(song, next)), copies: true }
    } catch (e) {
      if (!(e instanceof EditError)) throw e
      this.preview = null
    }
  }

  private click({ hit, before, x, y }: Press): void {
    const { ctrl, shift } = this.held
    if (!hit) {
      if (ctrl || shift) return
      select([])
      this.host.pickGhost(x, y)
      return
    }
    const { id } = hit.block
    if (ctrl && before.has(id)) select([...before].filter((x) => x !== id))
    else select(ctrl || shift ? [...before, id] : [id])
  }

  private frame(press: Press): void {
    const { scene, view } = this.host
    if (!scene) return
    const tick = xToTick(view, Math.min(Math.max(0, this.at.x), view.width))
    this.area = {
      from: Math.min(tick, press.tick), to: Math.max(tick, press.tick),
      top: Math.min(this.at.y, press.y), bottom: Math.max(this.at.y, press.y),
    }
    select([...(this.held.ctrl || this.held.shift ? press.before : []), ...blocksIn(scene, this.area)])
  }

  /** Rechnet die Vorschau mit denselben Funktionen wie die Änderung. Eine Kopie zeigt sie als Geist, das kostet nichts. */
  private show(press: Press, hit: Hit): void {
    const { song } = useStudio.getState()
    if (!song) return
    const plan = this.planFor(press, hit)
    this.host.setCursor(CURSORS[plan.kind])
    const old = this.plan
    if (old && old.kind === plan.kind && old.ticks === plan.ticks && old.seconds === plan.seconds && old.tracks === plan.tracks && old.least === plan.least) return
    this.plan = plan
    try {
      const ids = selected()
      const next = apply(song, [...ids], plan, true, this.host.durationOf)
      const copied = plan.kind === "copy" || plan.kind === "ghost"
      this.preview = next === song ? null : { scene: buildScene(next, folded()), ids: copied ? new Set(addedBlocks(song, next)) : ids, copies: copied }
    } catch (e) {
      if (!(e instanceof EditError)) throw e
      this.preview = null           // zu viele Blöcke: Die Meldung kommt beim Loslassen
    }
  }

  private planFor(press: Press, { lane, block, zone }: Hit): Plan {
    const { view } = this.host
    const { clock, lanes } = this.host.scene!
    // Umschalt+Alt am rechten Rand dehnt den Clip, mit Raster. Alt allein kürzt ohne Raster. Es bleibt beim Dehnen, auch wenn die Tasten vor der Maus losgehen.
    const stretch = press.stretch ||= zone === "end" && block.clip !== undefined && this.held.shift && this.held.alt
    const free = this.held.alt && !stretch
    const fade = zone === "fadeIn" || zone === "fadeOut" ? block.clip![zone] : null
    const origin = fade ?? (zone === "end" ? block.end : block.start)
    const target = Math.max(0, origin + (this.at.x + view.scroll) / view.scale - press.tick)
    const snap = this.host.snapAt(target)
    // Nur nach oben oder unten gezogen: Die Zeit bleibt, auch wenn der Block neben dem Raster liegt
    const still = zone === "body" && Math.abs(target - origin) * view.scale < DRAG_PX
    // Gemischte Auswahl: Der früheste hält alle am Songanfang an, Blöcke wie Clips.
    const chosen = selected()
    const first = zone === "body" ? lanes.flatMap((l) => l.members ?? [l]).flatMap((l) => l.blocks).reduce((m, b) => (chosen.has(b.id) ? Math.min(m, b.start) : m), block.start) : 0
    const place = still ? origin : Math.max(zone === "body" ? origin - first : 0, free ? target : snap.tick)
    const ticks = Math.round(place - origin)
    const seconds = clock.toSeconds(place) - clock.toSeconds(origin)
    const least = free ? LEAST : Math.max(LEAST, snap.step)
    const plan = { ticks, seconds, id: block.id, tracks: 0, audio: block.clip !== undefined, least }
    if (stretch) return { ...plan, kind: "stretch", seconds: clock.toSeconds(place) }
    if (zone === "fadeIn") return { ...plan, kind: zone, seconds: Math.max(0, clock.toSeconds(place) - clock.toSeconds(block.start)) }
    if (zone === "fadeOut") return { ...plan, kind: zone, seconds: Math.max(0, clock.toSeconds(block.end) - clock.toSeconds(place)) }
    if (zone !== "body") return { ...plan, kind: zone }
    const kind = this.held.ctrl ? (this.held.shift ? "ghost" : "copy") : "move"
    return { ...plan, kind, tracks: this.rows(lane), least: 0 }
  }

  /** So viele Spuren derselben Art liegt der Zeiger tiefer. Über einer anderen gilt die nächstgelegene passende. */
  private rows(from: number): number {
    const { lanes } = this.host.scene!
    const same = lanes.flatMap((l, i) => ((lanes[from].audio ? l.audio : l.midi) ? [i] : []))
    const row = Math.floor(this.at.y / ROW_PITCH)
    const near = same.reduce((best, i) => (Math.abs(i - row) < Math.abs(best - row) ? i : best), from)
    return lanes[near].nr - lanes[from].nr
  }

  private hover(x: number, y: number): void {
    const { scene, view } = this.host
    const hit = scene && hitBlock(scene, view, x, y)
    if (!hit && this.host.pen) return this.host.setCursor(this.freeLane(y) === null ? "not-allowed" : "crosshair")
    this.host.setCursor(!hit ? (this.host.overGhost(x, y) ? "pointer" : "") : hit.zone === "body" ? "grab" : CURSORS[hit.zone])
  }

  private reset(): void {
    this.press = null
    this.plan = null
    this.stroke = null
    this.preview = null
    this.area = null
    this.host.setCursor("")
    this.host.invalidate()
  }
}
