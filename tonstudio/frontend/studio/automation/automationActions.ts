// Befehle für die Punkte einer Kurve, gleich für Maus, Tasten, Menü und Felder. Gerechnet wird in edit/automation.ts.
import {
  curveOf, curvesOf, deletePoints, drawStroke, movePoints, removeCurve, setPoint, switchCurve, toggleHold, valueAt, type AutomationOwner,
} from "../../edit/automation"
import { isLogarithmic } from "../../edit/automationLine"
import { AUTOMATION, type AutomationParam, type AutomationPoint } from "../../edit/automationModel"
import { MAX_TICK } from "../../edit/limits"
import type { MasterCurve, Song } from "../../types"
import { editSong } from "../blockActions"
import { useStudio } from "../store"
import { choosePoints, chosenOf, ownerKey, useAutomation } from "./automationStore"
import { stepValue } from "./paramModel"

/** Kanalzug und Regler einer Kurve */
export interface CurveSpot {
  owner: AutomationOwner
  param: AutomationParam
}
export interface Shift {
  ticks: number
  /** Wert des angefassten Punkts vorher und nachher, die übrigen gehen auf dem Reglerweg mit */
  from: number
  to: number
}

const current = () => useStudio.getState().song
export const curveAt = ({ owner, param }: CurveSpot) => {
  const song = current()
  return song ? curveOf(song, owner, param) : undefined
}
export const chosenAt = (spot: CurveSpot): AutomationPoint[] => chosenOf(curveAt(spot), useAutomation.getState().chosen)

/** Wie weit gewählte Punkte (aufsteigend) höchstens rücken, ohne dass einer den Song verlässt */
export const fitShift = (points: readonly AutomationPoint[], ticks: number): number =>
  Math.min(MAX_TICK - points[points.length - 1].tick, Math.max(-points[0].tick, Math.round(ticks)))

/** Gibt vorhandenen Punkten neue Werte. In einem Zug: Bei Tausenden Punkten wäre einer nach dem anderen beim Ziehen zu langsam. */
function withValues(song: Song, { owner, param }: CurveSpot, values: ReadonlyMap<number, number>): Song {
  const [min, max] = AUTOMATION[param]
  const automation = curvesOf(song, owner).map((c) => (c.param !== param ? c : {
    ...c, points: c.points.map((p) => (values.has(p.tick) ? { ...p, value: Math.min(max, Math.max(min, Math.round(values.get(p.tick)! * 1000) / 1000)) || 0 } : p)),
  }))
  if (owner.kind === "master") return { ...song, master: { ...song.master, automation: automation as MasterCurve[] } }
  if (owner.kind === "track") return { ...song, tracks: song.tracks.map((t) => (t.id === owner.id ? { ...t, automation } : t)) }
  return { ...song, groups: song.groups?.map((g) => (g.id === owner.id ? { ...g, automation } : g)) }
}

/**
 * Verschiebt Punkte gemeinsam. Bei logarithmischen Reglern wachsen alle im selben Verhältnis: Auf der Zeichenfläche behält
 * die Auswahl so ihre Form.
 */
export function shiftPoints(song: Song, spot: CurveSpot, points: readonly AutomationPoint[], { ticks, from, to }: Shift): Song {
  const { owner, param } = spot
  const places = points.map((p) => p.tick)
  if (points.length < 2 || !isLogarithmic(param) || from === to) return movePoints(song, owner, param, places, { ticks, value: to - from })
  const [min, max] = AUTOMATION[param]
  const values = points.map((p) => p.value)
  const [low, high] = values.reduce(([a, b], v) => [Math.min(a, v), Math.max(b, v)], [Infinity, 0])
  const factor = Math.min(max / high, Math.max(min / low, to / from))
  const moved = movePoints(song, owner, param, places, { ticks })
  return withValues(moved, spot, new Map(points.map((p) => [p.tick + ticks, p.value * factor])))
}

const mergeOf = (what: string, { owner, param }: CurveSpot) => `automation_${what} ${ownerKey(owner)} ${param}`

export function putPointAt(spot: CurveSpot, tick: number, value: number): void {
  editSong("automation_set", (s) => setPoint(s, spot.owner, spot.param, tick, value))
  choosePoints([tick])
}
/** Setzt einen Punkt auf die Kurve, ohne ihren Verlauf zu ändern: der Einstieg mit der Tastatur */
export function putOnCurve(spot: CurveSpot, tick: number, knob: number): void {
  const curve = curveAt(spot)
  putPointAt(spot, tick, curve ? valueAt(curve.points, tick, spot.param) : knob)
}
/** `merge`: Gehaltene und schnell getippte Tasten werden ein Schritt. */
export function movePointsBy(spot: CurveSpot, points: readonly AutomationPoint[], shift: Shift, merge = false): void {
  if (points.length === 0) return
  editSong("automation_move", (s) => shiftPoints(s, spot, points, shift), merge ? mergeOf("move", spot) : undefined)
  choosePoints(points.map((p) => p.tick + shift.ticks), true)
}
export function setValues(spot: CurveSpot, points: readonly AutomationPoint[], value: number): void {
  editSong("automation_move", (s) => withValues(s, spot, new Map(points.map((p) => [p.tick, value]))))
}
export function drawLine(spot: CurveSpot, stroke: Iterable<{ tick: number; value: number }>): void {
  const points = [...stroke]
  editSong("automation_draw", (s) => drawStroke(s, spot.owner, spot.param, points))
  choosePoints([])
}
export function deleteChosen(spot: CurveSpot): void {
  const ticks = chosenAt(spot).map((p) => p.tick)
  if (ticks.length === 0) return
  editSong("automation_delete", (s) => deletePoints(s, spot.owner, spot.param, ticks))
  choosePoints([])
}
export function holdPoints(spot: CurveSpot, ticks: readonly number[]): void {
  if (ticks.length > 0) editSong("automation_hold", (s) => toggleHold(s, spot.owner, spot.param, ticks))
}

export const switchTo = ({ owner, param }: CurveSpot, on: boolean): void => editSong("automation_switch", (s) => switchCurve(s, owner, param, on))
export function dropCurve({ owner, param }: CurveSpot): void {
  editSong("automation_remove", (s) => removeCurve(s, owner, param))
  choosePoints([])
}

/** Wählt den nächsten Punkt vor oder hinter der Auswahl, ohne Auswahl den ersten hinter oder vor `from`. */
export function chooseNeighbour(spot: CurveSpot, direction: 1 | -1, from: number): AutomationPoint | undefined {
  const points = curveAt(spot)?.points ?? []
  const chosen = chosenAt(spot)
  const edge = direction > 0 ? chosen.at(-1)?.tick ?? from - 1 : chosen[0]?.tick ?? from + 1
  const next = direction > 0 ? points.find((p) => p.tick > edge) : points.findLast((p) => p.tick < edge)
  const found = next ?? (direction > 0 ? points.at(-1) : points[0])
  if (found) choosePoints([found.tick])
  return found
}

/**
 * Schritt nach links oder rechts, mit Pfeiltaste oder im Feld „Stelle“. Stellen anderer Punkte überspringt die Auswahl, sonst löschte sie unterwegs welche.
 * `next`: nächste Rasterstelle, `null` am Ende
 */
export function nudgeTime(spot: CurveSpot, next: (tick: number) => number | null): void {
  const chosen = chosenAt(spot)
  if (chosen.length === 0) return
  const mine = new Set(chosen.map((p) => p.tick))
  const others = new Set(curveAt(spot)!.points.filter((p) => !mine.has(p.tick)).map((p) => p.tick))
  const start = chosen[0].tick
  for (let to = next(start); to !== null; to = next(to)) {
    const ticks = fitShift(chosen, to - start)
    if (ticks !== to - start) return
    if (chosen.some((p) => others.has(p.tick + ticks))) continue
    return movePointsBy(spot, chosen, { ticks, from: 0, to: 0 }, true)
  }
}
export function nudgeValue(spot: CurveSpot, steps: number, fine: boolean): void {
  const chosen = chosenAt(spot)
  if (chosen.length === 0) return
  const { value } = chosen[0]
  movePointsBy(spot, chosen, { ticks: 0, from: value, to: stepValue(spot.param, value, steps, fine) }, true)
}
