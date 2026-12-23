// Was die Leisten unter den Noten zeigen: Auswahl, Verlauf der Werte, Reglerstand beim Eintritt in den Block, Raster und
// Höhe. Reine Funktionen.
import { CC_RESET, RESET_BY_121, stateAt } from "../../../core/chase"
import type { FlatEvent } from "../../../core/flatten"
import { PPQ } from "../../../core/time"
import { Budget, placeTrack } from "../../../core/place"
import { EngineError } from "../../../engine/errors"
import { eventValue, isLane, standardValue, type LaneKind } from "../../../edit/lanes"
import type { MidiEvent, MidiTrack, Part, Pattern, Song } from "../../../types"
import { snapCell, snapStep, type BarStretch, type SnapMode } from "../../timeline/grid"

/** „velocity“, „bend“, „pressure“ oder „cc7“ */
export type LaneId = string
export const VELOCITY_LANE = "velocity"
/** Diese stehen immer zur Wahl. */
export const LANES = [VELOCITY_LANE, "cc7", "cc11", "cc64", "cc1", "bend"] as const
/** Weitere mit eigenem Namen, die übrigen heißen nach ihrer Nummer. */
export const NAMED_LANES = [...LANES, "pressure", "cc10", "cc66", "cc67", "cc71", "cc74", "cc91", "cc93"] as const

const idOf = (e: MidiEvent): LaneId => (e[1] === "cc" ? `cc${e[2]}` : e[1])

/** Anschlag und Unbekanntes haben keine Regler-Leiste. */
export function laneOf(id: LaneId): LaneKind | null {
  if (id === "bend" || id === "pressure") return { type: id }
  const controller = /^cc\d{1,3}$/.test(id) ? Number(id.slice(2)) : -1
  const lane = { type: "cc", controller } as const
  return controller >= 0 && isLane(lane) ? lane : null
}

/** Immer angebotene Leisten, dazu alles aus dem Block und die gerade gewählte. */
export function laneChoice(pattern: Pattern, current: LaneId): LaneId[] {
  const extra = new Set<LaneId>([current])
  for (const e of pattern.events) extra.add(idOf(e))
  const number = (id: LaneId) => (id.startsWith("cc") ? Number(id.slice(2)) : 128)
  const more = [...extra].filter((id) => !(LANES as readonly string[]).includes(id) && laneOf(id))
  return [...LANES, ...more.sort((a, b) => number(a) - number(b))]
}

export interface LaneStep {
  tick: number
  value: number
}

/** Verlauf einer Leiste nach Zeit, je Tick nur der letzte Wert. „Regler zurücksetzen“ zählt mit. */
export function laneSteps(pattern: Pattern, id: LaneId): LaneStep[] {
  const lane = laneOf(id)
  if (!lane) return []
  const resettable = RESET_BY_121.includes(id)
  const out: LaneStep[] = []
  let sorted = true
  for (const e of pattern.events) {
    const own = idOf(e) === id
    if (!own && !(resettable && e[1] === "cc" && e[2] === CC_RESET)) continue
    if (out.length > 0 && e[0] < out[out.length - 1].tick) sorted = false
    out.push({ tick: e[0], value: own ? eventValue(e) : standardValue(lane) })
  }
  if (!sorted) out.sort((a, b) => a.tick - b.tick)
  return out.filter((step, i) => out[i + 1]?.tick !== step.tick)
}

/**
 * Stand eines Reglers beim Eintritt in einen Block, aus allem, was die Spur vorher einstellt. Auf demselben Tick gelten
 * frühere Blöcke der Liste zuerst, dort stehen auch die Stand-Blöcke des Songablaufs.
 */
export function laneBefore(patterns: Song["patterns"], track: MidiTrack, part: Part, lane: LaneKind): number {
  const own = track.parts.findIndex((p) => p.id === part.id)
  if (own < 0) return standardValue(lane)          // nur auf einem Platz, davor spielt nichts
  const start = part.tick_start
  const silent: Song["patterns"] = {}
  for (const p of track.parts) if (p.tick_start <= start) silent[p.pattern_id] = { ...patterns[p.pattern_id], notes: [] }
  const placed = (parts: Part[], until: number) =>
    placeTrack(silent, { ...track, parts: parts.filter((p) => p.tick_start <= start) }, new Budget()).events.filter((e) => e.tick < until)
  try {
    const events = [...placed(track.parts.slice(0, own), start + 1), ...placed(track.parts.slice(own + 1), start)]
      .sort((a, b) => a.tick - b.tick).map(({ tick, event }): FlatEvent => ({ time: tick, type: "event", event }))
    const id = lane.type === "cc" ? `cc${lane.controller}` : lane.type
    const last = stateAt(events, Infinity).find((e) => idOf(e) === id)
    return last ? eventValue(last) : standardValue(lane)
  } catch (error) {
    // Zu viele Wiederholungen: Dann spielt der Song ohnehin nicht, und der Motor meldet es.
    if (error instanceof EngineError) return standardValue(lane)
    throw error
  }
}

/** Ohne Raster ist ein Feld so breit (Pixel), damit ein Klick den Strich einer Note trifft, … */
const FREE_PX = 6
/** … und mindestens so lang (Ticks), damit eine Linie den Block nicht mit Reglern füllt. */
const FREE_TICKS = 10
const mod = (a: number, b: number) => ((a % b) + b) % b

/** Feiner als ein Sechzehntel teilt das automatische Raster nicht. */
const SIXTEENTH = PPQ / 4

/**
 * Rasterfelder für die ganze Form, ausgerichtet an der Stelle, an der sie beginnt. Weit herausgezoomt zeigt „auto“ nur noch
 * Takte: Eine Kurve wäre dann eine grobe Treppe, deshalb werden die Felder geteilt, solange sie breit genug bleiben.
 */
export function laneRaster(bars: readonly BarStretch[], tick: number, scale: number, mode: SnapMode): { step: number; origin: number } {
  if (mode === "off") {
    const step = Math.max(FREE_TICKS, Math.round(FREE_PX / scale))
    return { step, origin: mod(Math.round(step / 2) - Math.round(tick), step) }
  }
  let step = snapStep(bars, tick, scale, mode)
  if (mode === "auto") while (step > SIXTEENTH && (step / 2) * scale >= FREE_PX) step /= 2
  return { step, origin: mod(-snapCell(bars, tick, scale, mode).from, step) }
}

/** Luft oben und unten in der Leiste, damit auch 0 und 127 zu greifen sind */
export const PAD = 4
/** Kopfzeile der Leiste. Sie bleibt auch eingeklappt stehen. */
export const LANE_HEAD = 22
export const LANE_MIN = 44
const LANE_MAX = 160
const LANE_SHARE = 0.3
/** So viel bleibt den Noten, sonst beginnt die Leiste eingeklappt. */
export const NOTES_MIN = 100

/** `space`: Höhe für Noten, Kopfzeile und Leiste zusammen */
export const laneFits = (space: number): boolean => space - LANE_HEAD - LANE_MIN >= NOTES_MIN
export const laneHeight = (space: number): number =>
  Math.max(LANE_MIN, Math.min(LANE_MAX, Math.round(space * LANE_SHARE), space - LANE_HEAD - NOTES_MIN))
