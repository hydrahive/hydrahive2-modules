// Maus auf den Noten: Klick, Auswahlrahmen und Zeichnen. Läuft außerhalb von React wie timeline/blockTool.ts, der Song
// ändert sich erst beim Loslassen. `x` und `y` zählen ab der linken oberen Ecke der Notenfläche.
import type { NoteSet } from "../../edit/noteList"
import type { Note } from "../../types"
import type { Held } from "../timeline/blockTool"
import { tickToX, xToTick, type View } from "../timeline/view"
import { addNote } from "./noteActions"
import { chooseNotes, chosenNotes } from "./noteSelection"
import { drawnNote, notesBetween, type Roll } from "./roll"

/** Was das Werkzeug von der Pianorolle braucht */
export interface RollHost {
  readonly view: View
  /** Höhe der Notenfläche */
  readonly height: number
  readonly roll: Roll | null
  readonly pen: boolean
  pitchAt(y: number): number
  /** Rasterfeld um eine Stelle */
  cellAt(tick: number): { from: number; to: number }
  /** `false`: Weiter geht es nicht. */
  panBy(dx: number, dy: number): boolean
  invalidate(): void
  setCursor(cursor: string): void
  /** Kurz vorhören */
  sound(pitch: number, velocity: number): void
}

/** Auswahlrahmen in Ticks und Tonhöhen, beide Enden gehören dazu */
export interface NoteArea {
  from: number
  to: number
  low: number
  high: number
}

interface Press {
  x: number
  y: number
  tick: number
  pitch: number
  hit: Note | null
  paint: boolean
  moved: boolean
  before: NoteSet
}

const DRAG_PX = 4
const MIN_NOTE_PX = 4
/** Ohne Raster bleibt eine Note mindestens ein Vierundsechzigstel lang. */
const LEAST = 30
const PULL_MAX = 24
const PULL_SOFT = 4

export class RollTool {
  area: NoteArea | null = null
  /** Note, die gerade gezeichnet wird */
  draft: Note | null = null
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

  hit(x: number, y: number): Note | null {
    const { roll, view } = this.host
    if (!roll || x < 0 || y < 0) return null
    const pitch = this.host.pitchAt(y)
    const found = notesBetween(roll.pattern, xToTick(view, x - MIN_NOTE_PX), xToTick(view, x) + 1)
    return found.findLast((n) => n[2] === pitch && x >= tickToX(view, n[0]) && x < Math.max(tickToX(view, n[0]) + MIN_NOTE_PX, tickToX(view, n[0] + n[1]))) ?? null
  }

  down(x: number, y: number, held: Held): void {
    const { roll, view, pen } = this.host
    if (!roll) return
    const hit = this.hit(x, y)
    const paint = pen && !hit && !held.ctrl && !held.shift
    this.press = { x, y, tick: xToTick(view, x), pitch: this.host.pitchAt(y), hit, paint, moved: false, before: chosenNotes() }
    this.held = held
    this.at = { x, y }
    if (paint) {
      this.paint(this.press)
      if (this.draft) this.host.sound(this.draft[2], this.draft[3])
    } else if (hit) {
      this.host.sound(hit[2], hit[3])
      if (!held.ctrl && !held.shift && !chosenNotes().has(hit)) chooseNotes(roll.part.pattern_id, [hit])
    }
  }

  move(x: number, y: number, held: Held): void {
    const { press } = this
    if (!press) return this.hover(x, y)
    if (!press.moved && Math.hypot(x - press.x, y - press.y) < DRAG_PX) return
    press.moved = true
    this.at = { x, y }
    this.hold(held)
  }

  /** Tasten wirken auch ohne Mausbewegung. */
  hold(held: Held): void {
    this.held = held
    const { press } = this
    if (!press?.moved) return
    if (press.paint) this.paint(press)
    else if (!press.hit) this.frame(press)          // Noten zu ziehen folgt mit den übrigen Werkzeugen
    this.host.invalidate()
  }

  /** Einmal je Bild: Neben der Fläche geht der Ausschnitt mit. `true`: Es ging weiter. */
  pull(): boolean {
    const { press, at, host } = this
    if (!press?.moved || press.hit) return false
    const over = (value: number, size: number) => Math.max(-PULL_MAX, Math.min(PULL_MAX, (value < 0 ? value : Math.max(0, value - size)) / PULL_SOFT))
    if (!host.panBy(over(at.x, host.view.width), press.paint ? 0 : over(at.y, host.height))) return false
    this.hold(this.held)
    return true
  }

  up(): void {
    const { press, draft } = this
    const { roll } = this.host
    this.reset()
    if (!press || !roll) return
    if (press.paint) {
      if (draft) addNote(roll.part.pattern_id, draft)
    } else if (!press.moved) this.click(press, roll.part.pattern_id)
  }

  /** `false`: Es gab nichts abzubrechen. */
  cancel(): boolean {
    const { press } = this
    if (!press) return false
    this.reset()
    if (this.host.roll) chooseNotes(this.host.roll.part.pattern_id, press.before)
    return true
  }

  /** Doppelklick auf eine freie Stelle: eine Note über ein Rasterfeld, auch ohne Stift */
  double(x: number, y: number): void {
    const { roll, view } = this.host
    if (!roll || this.hit(x, y)) return
    const at = xToTick(view, x)
    const note = drawnNote(roll.pattern, this.host.pitchAt(y), { at, ...this.host.cellAt(at) })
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
    this.draft = drawnNote(roll.pattern, press.pitch, { at: press.tick, from, to: Math.max(from + LEAST, free ? b : cellAt(b).to) })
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

  private hover(x: number, y: number): void {
    const { roll, view, pen } = this.host
    const hit = this.hit(x, y)
    this.host.setCursor(hit ? "pointer" : !pen ? "" : roll && xToTick(view, x) < roll.pattern.length ? "crosshair" : "not-allowed")
  }

  private reset(): void {
    this.press = null
    this.area = null
    this.draft = null
    this.host.setCursor("")
    this.host.invalidate()
  }
}
