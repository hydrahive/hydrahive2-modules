// Noten ans Raster rücken. Reine Funktionen in der Form aus noteList.ts.
//
// Regel am Pattern-Rand: Rastet eine Note kurz vor dem Ende auf das Ende, meint sie die Eins der nächsten Runde.
// - Wiederholt sich der Block (`repeats`), ist das Pattern ein Kreis: Die Note kommt an den Anfang und klingt in jeder
//   weiteren Runde genau dort, wo sie hingehört. Rastet eine Note vor den Anfang, kommt sie entsprechend ans Ende.
//   Das gilt nur, wenn das Raster in der Pattern-Länge aufgeht. Sonst läge sie am Anfang wieder neben dem Raster.
// - Sonst nimmt sie den letzten Rasterpunkt im Pattern. Am Ende selbst wäre sie weg, einen Tick davor unhörbar: Die
//   Wiedergabe schneidet am Blockende ab.
// - Liegt gar kein Rasterpunkt im Pattern, bleibt die Note stehen.
// Fallen zwei Noten aufeinander, bleiben beide erhalten. Zum Aufräumen gibt es „Doppelte entfernen“.
import { seededRandom } from "../core/random"
import type { Note, Pattern } from "../types"
import { MAX_TICK } from "./limits"
import type { NoteEdit, NoteSet } from "./noteList"

export interface GridPlace {
  /** Abstand des Pattern-Anfangs zu einem Taktstrich davor, in Ticks (Blockanfang minus `offset` des Blocks) */
  origin: number
  /** Der Block ist länger als sein Pattern */
  repeats?: boolean
}

export interface QuantizeOptions extends GridPlace {
  /** Gerader Rasterabstand in Ticks, z. B. 240 für Achtel */
  step: number
  /** Drei auf zwei. Zusammen mit `dotted` hebt es sich auf. */
  triplet?: boolean
  dotted?: boolean
  /**
   * 0 gerade, `TRIPLET_SWING` triolisch, 1 so spät wie punktiert: Jeder zweite Rasterpunkt kommt bis zu einem halben
   * Schritt später. Wirkt nur im geraden Raster, sonst lägen die Paare quer zu den Zählzeiten.
   */
  swing?: number
  /** 0 lässt alles stehen, 1 rückt ganz aufs Raster */
  strength?: number
  /** Anfang rasten. Ohne `ends` bleibt die Länge. */
  starts?: boolean
  /** Ende rasten. Ohne `starts` bleibt der Anfang. */
  ends?: boolean
}

export const TRIPLET_SWING = 2 / 3

const EPS = 1e-6
const unit = (value: number) => Math.min(1, Math.max(0, value || 0))

/** Rasterpunkte sind durchnummeriert, Nummer 0 liegt auf dem Taktstrich. Alle Stellen zählen ab Pattern-Anfang. */
class Grid {
  readonly step: number
  private readonly origin: number
  private readonly late: number

  /** Ein ungültiger Abstand wird zu 1 Tick und ändert damit nichts. */
  constructor(step: number, origin: number, swing = 0) {
    this.step = Number.isFinite(step) ? Math.max(1, step) : 1
    this.origin = Number.isFinite(origin) ? origin : 0
    this.late = (swing * this.step) / 2
  }

  at(index: number): number {
    return Math.round(index * this.step + (index % 2 === 0 ? 0 : this.late) - this.origin + EPS)
  }

  /** Nächstgelegener Punkt. Genau in der Mitte zählt der spätere, wie beim Einrasten der Blöcke. */
  nearest(tick: number): number {
    const first = Math.floor((tick + this.origin) / this.step) - 1
    let best = first
    for (let i = first + 1; i <= first + 2; i++) {
      if (Math.abs(this.at(i) - tick) <= Math.abs(this.at(best) - tick)) best = i
    }
    return best
  }

  /** Geht das Raster in der Pattern-Länge auf? Nur dann passt es in jeder Runde. Mit Swing müssen die Paare aufgehen. */
  closes(length: number): boolean {
    const rounds = length / (this.late > 0 ? 2 * this.step : this.step)
    return Math.round(rounds) > 0 && Math.abs(rounds - Math.round(rounds)) < EPS
  }

  /** Punkt für einen Noten-Anfang nach der Regel am Rand. `lap`: so weit liegt das Ziel neben diesem Punkt. */
  inside(tick: number, length: number, repeats: boolean): { index: number; lap: number } | undefined {
    let index = this.nearest(tick)
    const past = this.at(index) >= length
    if (!past && this.at(index) >= 0) return { index, lap: 0 }
    if (repeats && this.closes(length)) {
      const points = Math.round(length / this.step)
      return past ? { index: index - points, lap: length } : { index: index + points, lap: -length }
    }
    while (past && this.at(index) >= length) index--
    while (!past && this.at(index) < 0) index++
    return this.at(index) >= 0 && this.at(index) < length ? { index, lap: 0 } : undefined
  }
}

/** Dieselbe Note mit neuen Werten. Der Zusatz bleibt, ohne Unterschied auch das Objekt. */
function changed(note: Note, tick: number, duration: number, velocity: number): Note {
  if (tick === note[0] && duration === note[1] && velocity === note[3]) return note
  const next = [...note] as Note
  next[0] = tick
  next[1] = Math.min(MAX_TICK, Math.max(1, duration))
  next[3] = Math.min(127, Math.max(1, velocity))
  return next
}

/** Wendet `edit` auf jede gewählte Note an. Noten, die außerhalb des Patterns beginnen, klingen nie und bleiben. */
function editEach(pattern: Pattern, chosen: NoteSet, edit: (note: Note) => Note): NoteEdit {
  const kept = new Set<Note>()
  let same = true
  const notes = pattern.notes.map((note) => {
    if (!chosen.has(note)) return note
    const next = note[0] >= 0 && note[0] < pattern.length ? edit(note) : note
    if (next !== note) same = false
    kept.add(next)
    return next
  })
  return { notes: same ? pattern.notes : notes, chosen: kept }
}

/** Zurück ins Pattern, wenn eine Note über den Rand gewandert ist */
const wrap = (tick: number, length: number) => (tick >= length ? tick - length : tick < 0 ? tick + length : tick)

/**
 * Rückt Anfang und Ende ans Raster. Das Raster läuft vom Taktstrich, den `origin` nennt, ohne Neubeginn weiter.
 * Ein Ende rastet immer hinter den Anfang und kürzt eine Note nie unter einen viertel Rasterschritt: Sonst bliebe von
 * kurzen Schlägen nur ein Knacken.
 */
export function quantizeNotes(pattern: Pattern, chosen: NoteSet, options: QuantizeOptions): NoteEdit {
  const { triplet = false, dotted = false, starts = true, ends = false, repeats = false } = options
  const strength = unit(options.strength ?? 1)
  const step = options.step * (triplet ? 2 / 3 : 1) * (dotted ? 3 / 2 : 1)
  const grid = new Grid(step, options.origin, triplet === dotted ? unit(options.swing ?? 0) : 0)
  const toward = (from: number, to: number) => from + Math.round((to - from) * strength)

  return editEach(pattern, chosen, (note) => {
    const [tick, duration, , velocity] = note
    const point = starts ? grid.inside(tick, pattern.length, repeats) : undefined
    const start = point ? grid.at(point.index) + point.lap : tick
    const moved = toward(tick, start)
    if (!ends) return changed(note, wrap(moved, pattern.length), duration, velocity)
    const end = tick + duration
    let index = grid.nearest(end)
    const fits = (at: number) => at > start && (at >= end || at - start >= grid.step / 4)
    while (!fits(grid.at(index))) index++
    return changed(note, wrap(moved, pattern.length), Math.max(1, toward(end, grid.at(index)) - moved), velocity)
  })
}

/** Spielgefühl eines Patterns: je Rasterstelle, wie weit daneben und wie laut gespielt wurde */
export interface Groove {
  step: number
  /** Stelle 0 liegt auf dem Taktstrich. `null`: Dort spielt nichts. Hinter der letzten Stelle geht es von vorn los. */
  points: readonly ({ shift: number; velocity: number } | null)[]
}

const modulo = (index: number, size: number) => ((index % size) + size) % size

/**
 * Liest den Groove aus einem Pattern. `step` sollte so fein sein wie die gespielten Noten: Was mehr als einen halben
 * Schritt daneben liegt, zählt zur Nachbarstelle. `origin` wie bei `GridPlace`.
 */
export function grooveOf(pattern: Pattern, step: number, origin = 0): Groove {
  const grid = new Grid(step, origin)
  const closes = grid.closes(pattern.length)
  const size = Math.max(1, Math.ceil(pattern.length / grid.step - EPS))
  const sums = Array.from({ length: size }, () => ({ shift: 0, velocity: 0, count: 0 }))
  for (const [tick, , , velocity] of pattern.notes) {
    if (tick < 0 || tick >= pattern.length) continue
    const index = grid.nearest(tick)
    const at = grid.at(index)
    // Kurz vor dem Ende ist die Eins der nächsten Runde gemeint. Geht das Raster nicht auf, gibt es diese Stelle nicht.
    if (!closes && (at < 0 || at >= pattern.length)) continue
    const sum = sums[modulo(index, size)]
    sum.shift += tick - at
    sum.velocity += velocity
    sum.count++
  }
  return {
    step: grid.step,
    points: sums.map(({ shift, velocity, count }) => (count > 0 ? { shift: shift / count, velocity: velocity / count } : null)),
  }
}

export interface GrooveOptions extends GridPlace {
  /** 0 lässt den Einsatz stehen, 1 übernimmt ihn ganz */
  timing: number
  /** Dasselbe für den Anschlag */
  velocity: number
}

/**
 * Überträgt einen Groove. Längen bleiben, Noten an leeren Stellen auch. Am Rand: Wiederholt sich der Block, geht es im
 * Kreis weiter. Sonst hält eine Note vorn am Anfang an, und hinten bleibt sie stehen: Ein Groove verschiebt um
 * Haaresbreiten, da wäre ein Sprung zum vorigen Rasterpunkt ein Fehler.
 */
export function applyGroove(pattern: Pattern, chosen: NoteSet, groove: Groove, options: GrooveOptions): NoteEdit {
  const timing = unit(options.timing)
  const loudness = unit(options.velocity)
  const grid = new Grid(groove.step, options.origin)
  const { length } = pattern
  const circle = options.repeats === true && grid.closes(length)

  return editEach(pattern, chosen, (note) => {
    const [tick, duration, , velocity] = note
    const place = (circle && grid.inside(tick, length, true)) || { index: grid.nearest(tick), lap: 0 }
    const point = groove.points[modulo(place.index, groove.points.length)]
    if (!point) return note
    const target = grid.at(place.index) + place.lap + point.shift
    let moved = tick + Math.round((target - tick) * timing)
    if (circle) moved = wrap(moved, length)
    else if (moved >= length) moved = tick
    return changed(note, Math.max(0, moved), duration, velocity + Math.round((point.velocity - velocity) * loudness))
  })
}

export interface HumanizeOptions {
  /** Größte Abweichung je Richtung: Einsatz und Länge in Ticks, Anschlag in Stufen */
  ticks: number
  velocity: number
  length: number
  /** Derselbe Startwert ergibt dasselbe Ergebnis */
  seed: number
}

/**
 * Kleine Ungenauigkeiten, für jede Note einzeln, auch im Akkord. Gewürfelt wird nur im erlaubten Bereich: Am Rand
 * häufen sich die Noten dadurch nicht auf einem Tick. Eine Note wird höchstens halb so kurz.
 */
export function humanizeNotes(pattern: Pattern, chosen: NoteSet, options: HumanizeOptions): NoteEdit {
  const random = seededRandom(options.seed)
  const reach = (value: number) => Math.max(0, Math.round(value) || 0)
  const [ticks, loudness, longer] = [reach(options.ticks), reach(options.velocity), reach(options.length)]
  const around = (value: number, by: number, low: number, high: number) => {
    const from = Math.max(low, value - by)
    return from + Math.floor(random() * (Math.min(high, value + by) - from + 1))
  }
  // Immer drei Würfe je Note: Wer nur den Anschlag verstellt, behält die gewürfelten Einsätze.
  return editEach(pattern, chosen, (note) => {
    const [tick, duration, , velocity] = note
    const start = around(tick, ticks, 0, pattern.length - 1)
    const loud = around(velocity, loudness, 1, 127)
    return changed(note, start, around(duration, longer, Math.ceil(duration / 2), MAX_TICK), loud)
  })
}
