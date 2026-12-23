// Maus auf den Noten: Klick, Auswahlrahmen, Ziehen und die Werkzeuge. Läuft außerhalb von React wie
// timeline/blockTool.ts, der Song ändert sich erst beim Loslassen. `x` und `y` zählen ab der linken oberen Ecke der
// Notenfläche. Mit Stift, Pinsel und Akkord lassen sich vorhandene Noten weiter anfassen und ziehen.
import { chordPitches } from "../../edit/chordTool"
import { EditError } from "../../edit/errors"
import { pickNotes } from "../../edit/noteEdits"
import type { NoteSet } from "../../edit/noteList"
import { scaleSteps, snapPitch } from "../../edit/scales"
import type { Note } from "../../types"
import type { Held } from "../timeline/blockTool"
import { tickToX, xToTick, type View } from "../timeline/view"
import type { Harmony } from "./harmony/harmonyStore"
import { addNote, dropDrag, erase, glue, splitAt } from "./noteActions"
import { applyDrag, DRAG_CURSORS, LEAST, nextSame, type NoteDrag, type NotePreview } from "./noteDrag"
import { chooseNotes, chosenNotes } from "./noteSelection"
import { drawnNote, notesBetween, VELOCITY, type Roll } from "./roll"

export const ROLL_TOOLS = ["select", "pen", "brush", "erase", "split", "glue", "chord"] as const
export type RollToolName = (typeof ROLL_TOOLS)[number]

/** Was das Werkzeug von der Pianorolle braucht */
export interface RollHost {
  readonly view: View
  /** Höhe der Notenfläche */
  readonly height: number
  readonly roll: Roll | null
  readonly toolName: RollToolName
  /** Tonleiter und Akkord, die gerade gelten */
  readonly harmony: Harmony
  pitchAt(y: number): number
  /** Rasterfeld um eine Stelle */
  cellAt(tick: number): { from: number; to: number }
  /** `false`: Weiter geht es nicht. */
  panBy(dx: number, dy: number): boolean
  invalidate(): void
  setCursor(cursor: string): void
  /** Kurz vorhören */
  sound(pitches: number | readonly number[], velocity: number): void
}

/** Auswahlrahmen in Ticks und Tonhöhen, beide Enden gehören dazu */
export interface NoteArea {
  from: number
  to: number
  low: number
  high: number
}

/** Was der Druck tut: `tap` wirkt beim Loslassen auf die Note (Teilen, Kleben). */
type Action = "drag" | "frame" | "paint" | "brush" | "chord" | "erase" | "tap"

interface Press {
  action: Action
  /** Wo die Note angefasst wurde */
  zone: "start" | "end" | "body"
  x: number
  y: number
  tick: number
  pitch: number
  hit: Note | null
  moved: boolean
  before: NoteSet
}

const DRAG_PX = 4
const MIN_NOTE_PX = 4
/** So breit ist der Rand zum Ziehen. Kürzere Noten als `MIN_EDGES_PX` lassen sich nur verschieben. */
const EDGE_PX = 5
const MIN_EDGES_PX = 16
/** Der Radierer prüft seinen Weg in diesen Abständen, sonst überspränge eine schnelle Bewegung Noten. */
const ERASE_PX = 3
const PULL_MAX = 24
const PULL_SOFT = 4

export class RollTool {
  area: NoteArea | null = null
  /** Note, die gerade gezeichnet wird */
  draft: Note | null = null
  /** Noten, die gerade gezogen, gemalt oder radiert werden */
  preview: NotePreview | null = null
  /** Hier würde die Schere die Note unter dem Zeiger teilen. */
  cut: { note: Note; tick: number } | null = null
  private dragged: NoteDrag | null = null
  /** Zuletzt vorgehörte Tonhöhe */
  private heard = -1
  private press: Press | null = null
  private held: Held = { ctrl: false, shift: false, alt: false }
  private at = { x: 0, y: 0 }
  private readonly host: RollHost

  constructor(host: RollHost) {
    this.host = host
  }

  get active(): boolean {
    return this.press !== null
  }

  /** Oberste Note an dieser Stelle, ohne die in `without` */
  hit(x: number, y: number, without?: NoteSet): Note | null {
    const { roll, view } = this.host
    if (!roll || x < 0 || y < 0) return null
    const pitch = this.host.pitchAt(y)
    const found = notesBetween(roll.pattern, xToTick(view, x - MIN_NOTE_PX), xToTick(view, x) + 1)
    return found.findLast((n) => n[2] === pitch && !without?.has(n) && x >= tickToX(view, n[0]) && x < Math.max(tickToX(view, n[0]) + MIN_NOTE_PX, tickToX(view, n[0] + n[1]))) ?? null
  }

  down(x: number, y: number, held: Held): void {
    const { roll, view, toolName } = this.host
    if (!roll) return
    const hit = this.hit(x, y)
    const more = held.ctrl || held.shift
    const free = more ? "frame" : toolName === "pen" ? "paint" : toolName === "brush" || toolName === "chord" ? toolName : "frame"
    const action: Action = toolName === "erase" ? "erase" : !hit ? free : toolName === "split" || toolName === "glue" ? "tap" : "drag"
    const press = this.press = {
      action, x, y, tick: xToTick(view, x), pitch: this.host.pitchAt(y), hit, moved: false, before: chosenNotes(),
      zone: hit && !more ? this.zone(hit, x) : "body",
    }
    this.held = held
    this.at = { x, y }
    if (action === "paint") {
      this.paint(press)
      if (this.draft) this.host.sound(this.draft[2], this.draft[3])
    } else if (action === "brush") {
      this.brush(press)
      if (this.preview) this.host.sound(this.tone(press.pitch), VELOCITY)
    } else if (action === "chord") {
      this.chord(press)
      if (this.dragged?.kind === "chord") this.host.sound(this.dragged.pitches, VELOCITY)
    } else if (action === "erase") this.rub(this.at, this.at)
    else if (hit) {
      this.heard = hit[2]
      this.host.sound(hit[2], hit[3])
      if (action === "drag" && !more && !chosenNotes().has(hit)) chooseNotes(roll.part.pattern_id, [hit])
    }
  }

  move(x: number, y: number, held: Held): void {
    const { press } = this
    if (!press) return this.hover(x, y, held)
    if (!press.moved) {
      if (Math.hypot(x - press.x, y - press.y) < DRAG_PX) return
      press.moved = true
      if (press.action === "drag" && !chosenNotes().has(press.hit!)) chooseNotes(this.host.roll!.part.pattern_id, [press.hit!])
    }
    const from = this.at
    this.at = { x, y }
    if (press.action === "erase") this.rub(from, this.at)
    this.hold(held)
  }

  /** Tasten wirken auch ohne Mausbewegung. */
  hold(held: Held): void {
    this.held = held
    const { press } = this
    if (!press?.moved) return
    if (press.action === "paint") this.paint(press)
    else if (press.action === "brush") this.brush(press)
    else if (press.action === "chord") this.chord(press)
    else if (press.action === "frame") this.frame(press)
    else if (press.action === "drag") this.drag(press, press.hit!)
    else if (press.action === "tap") this.aim(this.at.x, this.at.y)
    this.host.invalidate()
  }

  /**
   * Einmal je Bild: Neben der Fläche geht der Ausschnitt mit. `true`: Es ging weiter. Der Radierer rollt nicht, er
   * löschte sonst, was man noch gar nicht gesehen hat.
   */
  pull(): boolean {
    const { press, at, host } = this
    if (!press?.moved || press.action === "erase" || press.action === "tap") return false
    const flat = press.action === "paint" || press.action === "brush" || press.action === "chord" || press.zone !== "body"
    const over = (value: number, size: number) => Math.max(-PULL_MAX, Math.min(PULL_MAX, (value < 0 ? value : Math.max(0, value - size)) / PULL_SOFT))
    if (!host.panBy(over(at.x, host.view.width), flat ? 0 : over(at.y, host.height))) return false
    this.hold(this.held)
    return true
  }

  up(): void {
    const { press, draft, dragged, preview, at } = this
    const { roll } = this.host
    const alt = this.held.alt
    this.reset()
    if (!press || !roll) return
    const id = roll.part.pattern_id
    const { action, hit } = press
    if (action === "paint") {
      if (draft) addNote(id, draft)
    } else if (action === "erase") {
      if (preview) erase(id, preview.hidden)
    } else if (action === "tap") {
      if (hit && this.hit(at.x, at.y) === hit) this.tap(roll, hit, at.x, alt)
    } else if (dragged) dropDrag(id, chosenNotes(), dragged)
    else if (!press.moved) this.click(press, id)
  }

  /** `false`: Es gab nichts abzubrechen. */
  cancel(): boolean {
    const { press } = this
    if (!press) return false
    this.reset()
    if (this.host.roll) chooseNotes(this.host.roll.part.pattern_id, press.before)
    return true
  }

  /** Der Zeiger ist nicht mehr über den Noten. */
  leave(): void {
    if (!this.cut) return
    this.cut = null
    this.host.invalidate()
  }

  /**
   * Doppelklick auf eine freie Stelle: eine Note über ein Rasterfeld, auch ohne Stift. Radierer, Schere, Kleber
   * und Akkord setzen keine: Zweimal schnell radiert, stünde sonst eine neue da.
   */
  double(x: number, y: number): void {
    const { roll, view, toolName } = this.host
    if (!roll || ["erase", "split", "glue", "chord"].includes(toolName) || this.hit(x, y)) return
    const at = xToTick(view, x)
    const note = drawnNote(roll.pattern, this.tone(this.host.pitchAt(y)), { at, ...this.host.cellAt(at) })
    if (!note) return
    this.host.sound(note[2], note[3])
    addNote(roll.part.pattern_id, note)
  }

  private click({ hit, before }: Press, patternId: string): void {
    const { ctrl, shift } = this.held
    if (!hit) {
      if (!ctrl && !shift) chooseNotes(patternId, [])
    } else if (ctrl && before.has(hit)) chooseNotes(patternId, [...before].filter((n) => n !== hit))
    else chooseNotes(patternId, ctrl || shift ? [...before, hit] : [hit])
  }

  /** Füllt ganze Rasterfelder, mit Alt zählt die genaue Stelle. Die Tonhöhe bleibt die beim Ansetzen. */
  private paint(press: Press): void {
    const { roll, view, cellAt } = { roll: this.host.roll!, view: this.host.view, cellAt: (t: number) => this.host.cellAt(t) }
    const tick = xToTick(view, Math.min(Math.max(0, this.at.x), view.width))
    const [a, b] = [Math.min(tick, press.tick), Math.max(tick, press.tick)]
    const free = this.held.alt && press.moved
    const from = free ? a : cellAt(a).from
    this.draft = drawnNote(roll.pattern, this.tone(press.pitch), { at: press.tick, from, to: Math.max(from + LEAST, free ? b : cellAt(b).to) })
    this.host.invalidate()
  }

  private frame(press: Press): void {
    const { view, height } = this.host
    const roll = this.host.roll!
    const tick = xToTick(view, Math.min(Math.max(0, this.at.x), view.width))
    const pitch = this.host.pitchAt(Math.min(Math.max(0, this.at.y), height - 1))
    const area = this.area = {
      from: Math.min(tick, press.tick), to: Math.max(tick, press.tick), low: Math.min(pitch, press.pitch), high: Math.max(pitch, press.pitch),
    }
    const inside = notesBetween(roll.pattern, area.from, area.to).filter((n) => n[2] >= area.low && n[2] <= area.high)
    chooseNotes(roll.part.pattern_id, [...(this.held.ctrl || this.held.shift ? press.before : []), ...inside])
  }

  /** Rechnet die Vorschau immer vom Ausgangszustand aus, mit denselben Funktionen wie die Änderung. */
  private show(drag: NoteDrag): void {
    if (JSON.stringify(drag) === JSON.stringify(this.dragged)) return
    this.dragged = drag
    const { pattern } = this.host.roll!
    try {
      const edit = applyDrag(pattern, chosenNotes(), drag)
      const adds = drag.kind === "copy" || drag.kind === "brush" || drag.kind === "chord"
      this.preview = edit.notes === pattern.notes ? null : { hidden: adds ? new Set() : chosenNotes(), shown: [...edit.chosen] }
    } catch (e) {
      if (!(e instanceof EditError)) throw e
      this.preview = null          // zu viele Noten: Die Meldung kommt beim Loslassen
    }
  }

  private drag({ zone, tick, pitch }: Press, hit: Note): void {
    const { host, at, held } = this
    const { view } = host
    const end = hit[0] + hit[1]
    const origin = zone === "end" ? end : hit[0]
    const target = Math.max(0, origin + (at.x + view.scroll) / view.scale - tick)
    let to = this.snapped(target, held.alt)
    if (zone === "body") {
      // Nur nach oben oder unten gezogen: Die Zeit bleibt, auch wenn die Note neben dem Raster liegt
      if (Math.abs(target - origin) * view.scale < DRAG_PX) to = origin
      const rows = host.pitchAt(Math.min(Math.max(0, at.y), host.height - 1)) - pitch
      const scale = held.alt ? null : host.harmony.snap
      this.show({ kind: held.ctrl ? "copy" : "move", ticks: to - origin, ...(scale ? { pitch: scaleSteps(scale, hit[2], hit[2] + rows), scale } : { pitch: rows }) })
    } else {
      // Rastet der Rand auf oder hinter den anderen, gilt das Rasterfeld daneben. Länger wird die Note dadurch nie.
      if (zone === "end" && to <= hit[0]) to = Math.min(end, held.alt ? hit[0] + LEAST : host.cellAt(hit[0]).to)
      if (zone === "start" && to >= end) to = Math.max(hit[0], held.alt ? end - LEAST : host.cellAt(end - 1).from)
      this.show({ kind: zone, ticks: to - origin })
    }
    host.setCursor(DRAG_CURSORS[this.dragged!.kind])
    this.listen(hit)
  }

  /** Vorhören, wenn die angefasste Note eine andere Tonhöhe erreicht. Am Rand des Tonumfangs bleibt es still. */
  private listen(hit: Note): void {
    const chosen = chosenNotes()
    const place = this.preview ? pickNotes(this.host.roll!.pattern, chosen).indexOf(hit) : -1
    const pitch = this.preview?.shown[place]?.[2] ?? hit[2]
    if (pitch === this.heard) return
    this.heard = pitch
    this.host.sound(pitch, hit[3])
  }

  /** Malt Noten von je einem Rasterfeld. Die Tonhöhe bleibt die beim Ansetzen, mit Alt beginnt die Folge genau dort. */
  private brush(press: Press): void {
    const { view } = this.host
    const { from, to } = this.host.cellAt(press.tick)
    const step = Math.max(1, to - from)
    this.show({ kind: "brush", stroke: {
      from: this.held.alt && press.moved ? Math.round(press.tick) : from, to: xToTick(view, Math.min(Math.max(0, this.at.x), view.width)),
      pitch: this.tone(press.pitch), step, length: step, velocity: VELOCITY,
    } })
    this.host.invalidate()
  }

  /** Akkord über ganze Rasterfelder, Ziehen macht ihn länger. Der Druck gibt den Grundton vor. */
  private chord(press: Press): void {
    const { host } = this
    const { harmony, view } = host
    if (press.tick >= host.roll!.pattern.length) return
    const at = xToTick(view, Math.min(Math.max(0, this.at.x), view.width))
    const { from } = host.cellAt(Math.min(at, press.tick))
    const { to } = host.cellAt(Math.max(at, press.tick))
    this.show({ kind: "chord", tick: from, length: Math.max(LEAST, to - from), pitches: chordPitches(this.tone(press.pitch), harmony.chord), velocity: VELOCITY })
    host.invalidate()
  }

  /** Rastet auf die Tonleiter ein, mit Alt nicht. */
  private tone(pitch: number): number {
    const { snap } = this.host.harmony
    return snap && !this.held.alt ? snapPitch(snap, pitch) : pitch
  }

  /** Radiert auf dem Weg zwischen zwei Stellen, immer nur, was zu sehen ist. */
  private rub(from: { x: number; y: number }, to: { x: number; y: number }): void {
    const { view, height } = this.host
    const gone = new Set(this.preview?.hidden)
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / ERASE_PX))
    for (let i = 1; i <= steps; i++) {
      const [x, y] = [from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps]
      const hit = x < view.width && y < height ? this.hit(x, y, gone) : null
      if (hit) gone.add(hit)
    }
    if (gone.size === (this.preview?.hidden.size ?? 0)) return
    this.preview = { hidden: gone, shown: [] }
    this.host.invalidate()
  }

  /** Eine Note der Auswahl steht für alle gewählten. */
  private meant(hit: Note): NoteSet {
    return chosenNotes().has(hit) ? chosenNotes() : new Set([hit])
  }

  private tap(roll: Roll, hit: Note, x: number, alt: boolean): void {
    const id = roll.part.pattern_id
    if (this.host.toolName === "split") {
      const tick = this.cutTick(hit, x, alt)
      if (tick !== null) splitAt(id, this.meant(hit), tick)
      return
    }
    const meant = this.meant(hit)
    const next = meant.size > 1 ? null : nextSame(roll.pattern, hit)
    if (next) glue(id, new Set([hit, next]))
    else if (meant.size > 1) glue(id, meant)
  }

  /** Rasterstelle unter dem Zeiger, `null`: Sie liegt nicht in der Note. */
  private cutTick(note: Note, x: number, alt: boolean): number | null {
    const tick = this.snapped(xToTick(this.host.view, x), alt)
    return tick > note[0] && tick < Math.min(note[0] + note[1], this.host.roll!.pattern.length) ? tick : null
  }

  private snapped(tick: number, free: boolean): number {
    if (free) return Math.round(tick)
    const { from, to } = this.host.cellAt(tick)
    return tick - from < to - tick ? from : to
  }

  private zone(note: Note, x: number): Press["zone"] {
    const { view } = this.host
    const [left, right] = [tickToX(view, note[0]), tickToX(view, note[0] + note[1])]
    if (right - left < MIN_EDGES_PX) return "body"
    return x < left + EDGE_PX ? "start" : x >= right - EDGE_PX ? "end" : "body"
  }

  private hover(x: number, y: number, held: Held): void {
    this.held = held
    const { roll, view, toolName } = this.host
    const hit = this.hit(x, y)
    if (toolName === "split" || toolName === "glue") return this.aim(x, y)
    if (toolName === "erase") return this.host.setCursor(hit ? "pointer" : "")
    const paints = toolName === "pen" || toolName === "brush" || toolName === "chord"
    this.host.setCursor(hit ? (this.zone(hit, x) === "body" ? "grab" : "ew-resize")
      : !paints ? "" : roll && xToTick(view, x) < roll.pattern.length ? "crosshair" : "not-allowed")
  }

  /** Zeigt vorher, ob und wo Schere und Kleber wirken. */
  private aim(x: number, y: number): void {
    const { roll, toolName } = this.host
    const hit = this.hit(x, y)
    if (toolName === "split") {
      const tick = hit && this.cutTick(hit, x, this.held.alt)
      const cut = hit && tick !== null ? { note: hit, tick } : null
      if (cut?.tick !== this.cut?.tick || cut?.note !== this.cut?.note) this.host.invalidate()
      this.cut = cut
      return this.host.setCursor(!hit ? "" : cut ? "col-resize" : "not-allowed")
    }
    this.host.setCursor(!hit || !roll ? "" : this.meant(hit).size > 1 || nextSame(roll.pattern, hit) ? "pointer" : "not-allowed")
  }

  private reset(): void {
    this.press = null
    this.area = null
    this.draft = null
    this.preview = null
    this.dragged = null
    this.cut = null
    this.host.setCursor("")
    this.host.invalidate()
  }
}
