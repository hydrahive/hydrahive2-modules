// Automations-Kurven bearbeiten, als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song zurück,
// unberührte Kurven und Punkte bleiben dieselben Objekte. Werte außerhalb der Grenzen gelten als der nächste erlaubte,
// unbrauchbare Angaben zählen nicht. Eine Kurve hat immer mindestens einen Punkt: Mit dem letzten verschwindet sie.
import type { MasterCurve, Song, Track, TrackGroup } from "../types"
import { replaceRange, thin, indexAt, valueAt } from "./automationLine"
import { AUTOMATION, isParam, type AutomationCurve, type AutomationParam, type AutomationPoint } from "./automationModel"
import { effectOf, type EffectName } from "./effectModel"
import type { Channel } from "./effects"
import { MAX_TICK, withinLimits } from "./limits"
import { clamp } from "./parts"
import { putPoint, songTick } from "./points"

export { valueAt }
/** Spur, Gruppe oder Summe. An der Summe gibt es nur `gain_db`. */
export type AutomationOwner = Channel | { kind: "master" }

const ownerOf = (song: Song, owner: AutomationOwner): Track | TrackGroup | Song["master"] | undefined =>
  (owner.kind === "master" ? song.master : (owner.kind === "track" ? song.tracks : song.groups ?? []).find((x) => x.id === owner.id))
const NONE: AutomationCurve[] = []
export const curvesOf = (song: Song, owner: AutomationOwner): readonly AutomationCurve[] => ownerOf(song, owner)?.automation ?? NONE
export const curveOf = (song: Song, owner: AutomationOwner, param: AutomationParam): AutomationCurve | undefined => curvesOf(song, owner).find((c) => c.param === param)

/** Stellung des Reglers selbst, `undefined`: Den gibt es hier nicht. */
export function knobValue(song: Song, owner: AutomationOwner, param: AutomationParam): number | undefined {
  const item = ownerOf(song, owner)
  if (!item || !isParam(param) || (owner.kind === "master" && param !== "gain_db")) return undefined
  if (param === "gain_db") return item.gain_db ?? 0
  const strip = item as Track | TrackGroup
  if (param === "pan") return strip.pan ?? 0
  const [area, name, ...path] = param.split(".")
  if (area === "sends") return strip.sends?.[name] ?? 0
  return path.reduce<unknown>((value, field) => (value as Record<string, unknown>)[field], effectOf(strip.effects, name as EffectName)) as number
}

/** An Gruppe und Summe fehlt das leere Feld, so schreibt es auch der Server. */
function withCurves<T extends { automation?: AutomationCurve[] }>(item: T, curves: AutomationCurve[], always: boolean): T {
  const { automation: _, ...rest } = item
  return (curves.length > 0 || always ? { ...item, automation: curves } : rest) as T
}
function store(song: Song, owner: AutomationOwner, curves: AutomationCurve[]): Song {
  if (owner.kind === "master") return withinLimits({ ...song, master: withCurves(song.master, curves as MasterCurve[], false) })
  if (owner.kind === "track") return withinLimits({ ...song, tracks: song.tracks.map((t) => (t.id === owner.id ? withCurves(t, curves, true) : t)) })
  return withinLimits({ ...song, groups: song.groups!.map((g) => (g.id === owner.id ? withCurves(g, curves, false) : g)) })
}

/** Ändert eine vorhandene Kurve. Ohne Punkte fällt sie weg. */
function edit(song: Song, owner: AutomationOwner, param: AutomationParam, change: (curve: AutomationCurve) => Partial<AutomationCurve>): Song {
  const curve = curveOf(song, owner, param)
  if (!curve) return song
  const next = { ...curve, ...change(curve) }
  const samePoints = next.points === curve.points || (next.points.length === curve.points.length && next.points.every((p, i) => p === curve.points[i]))
  if (samePoints && next.on === curve.on) return song
  return store(song, owner, curvesOf(song, owner).flatMap((c) => (c !== curve ? [c] : next.points.length > 0 ? [samePoints ? { ...next, points: curve.points } : next] : [])))
}
const editPoints = (song: Song, owner: AutomationOwner, param: AutomationParam, change: (points: AutomationPoint[]) => AutomationPoint[]) =>
  edit(song, owner, param, ({ points }) => ({ points: change(points) }))

const allowed = (param: AutomationParam, value: number) => Math.round(clamp(value, ...AUTOMATION[param]) * 1000) / 1000 || 0

/** Legt eine Kurve an, die dort beginnt, wo der Regler gerade steht. Gibt es sie schon, ändert sich nichts. */
export function addCurve(song: Song, owner: AutomationOwner, param: AutomationParam, tick = 0): Song {
  const [value, at] = [knobValue(song, owner, param), songTick(tick)]
  if (value === undefined || at === null || curveOf(song, owner, param)) return song
  return store(song, owner, [...curvesOf(song, owner), { param, on: true, points: [{ tick: at, value }] }])
}
export const removeCurve = (song: Song, owner: AutomationOwner, param: AutomationParam): Song => edit(song, owner, param, () => ({ points: [] }))
/** Aus: Es gilt wieder der Regler, die Kurve bleibt gemerkt. */
export const switchCurve = (song: Song, owner: AutomationOwner, param: AutomationParam, on: boolean): Song => edit(song, owner, param, () => ({ on }))

/**
 * Setzt einen Punkt oder ändert den, der dort steht. Mitten in einem gehaltenen Stück hält auch der neue. Fehlt die Kurve,
 * entsteht sie vorher mit der Reglerstellung am Songanfang.
 */
export function setPoint(song: Song, owner: AutomationOwner, param: AutomationParam, tick: number, value: number): Song {
  const at = songTick(tick)
  if (at === null || !Number.isFinite(value)) return song
  return editPoints(addCurve(song, owner, param), owner, param, (points) => {
    const running = points[indexAt(points, at)]
    return putPoint(points, { tick: at, value: allowed(param, value), ...(running?.hold && { hold: true }) })
  })
}

/**
 * Verschiebt Punkte gemeinsam um Ticks und Wert. Stößt einer an eine Grenze, halten alle dort an, ihre Form bleibt. Andere
 * Punkte, auf deren Stelle sie landen, werden ersetzt.
 */
export function movePoints(song: Song, owner: AutomationOwner, param: AutomationParam, ticks: Iterable<number>, by: { ticks?: number; value?: number }): Song {
  const chosen = new Set(ticks)
  return editPoints(song, owner, param, (points) => {
    const moving = points.filter((p) => chosen.has(p.tick))
    if (moving.length === 0) return points
    const [min, max] = AUTOMATION[param]
    const shift = clamp(Math.round(Number.isFinite(by.ticks) ? by.ticks! : 0), -moving[0].tick, MAX_TICK - moving[moving.length - 1].tick)
    const values = moving.map((p) => p.value)
    const lift = clamp(Number.isFinite(by.value) ? by.value! : 0, min - values.reduce((a, b) => Math.min(a, b)), max - values.reduce((a, b) => Math.max(a, b)))
    if (shift === 0 && lift === 0) return points
    const moved = moving.map((p) => ({ ...p, tick: p.tick + shift, value: lift === 0 ? p.value : allowed(param, p.value + lift) }))
    const taken = new Set(moved.map((p) => p.tick))
    return [...points.filter((p) => !chosen.has(p.tick) && !taken.has(p.tick)), ...moved].sort((a, b) => a.tick - b.tick)
  })
}

export function deletePoints(song: Song, owner: AutomationOwner, param: AutomationParam, ticks: Iterable<number>): Song {
  const chosen = new Set(ticks)
  return editPoints(song, owner, param, (points) => points.filter((p) => !chosen.has(p.tick)))
}

/** Leert den Bereich von `from` bis vor `to`: Dazwischen läuft der Wert gerade, außerhalb ändert sich nichts. Liegt kein Punkt außerhalb, verschwindet die Kurve. */
export function clearRange(song: Song, owner: AutomationOwner, param: AutomationParam, from: number, to: number): Song {
  const start = songTick(from)
  const end = to === Infinity ? to : songTick(to)
  if (start === null || end === null) return song
  return editPoints(song, owner, param, (points) => {
    const inside = points.filter((p) => p.tick >= start && p.tick < end)
    if (inside.length === 0) return points
    return inside.length === points.length ? [] : replaceRange(points, param, start, end, [])
  })
}

/** Schaltet das Halten der genannten Punkte um. Halten noch nicht alle, halten danach alle. */
export function toggleHold(song: Song, owner: AutomationOwner, param: AutomationParam, ticks: Iterable<number>): Song {
  const chosen = new Set(ticks)
  return editPoints(song, owner, param, (points) => {
    const on = points.some((p) => chosen.has(p.tick) && !p.hold)
    return points.map((p) => {
      if (!chosen.has(p.tick) || !!p.hold === on) return p
      const { hold: _, ...rest } = p
      return on ? { ...rest, hold: true } : rest
    })
  })
}

/**
 * Setzt einen gezeichneten Strich ein. Er ersetzt, was zwischen seinem Anfang und Ende lag, und wird ausgedünnt. Davor und
 * danach bleibt die Kurve, wie sie war. Je Tick zählt der letzte Wert. Fehlt die Kurve, entsteht sie wie bei `setPoint`.
 */
export function drawStroke(song: Song, owner: AutomationOwner, param: AutomationParam, stroke: Iterable<{ tick: number; value: number }>): Song {
  if (!isParam(param)) return song
  const drawn = new Map<number, number>()
  for (const { tick, value } of stroke) {
    const at = songTick(tick)
    if (at !== null && Number.isFinite(value)) drawn.set(at, allowed(param, value))
  }
  if (drawn.size === 0) return song
  const line = thin([...drawn].map(([tick, value]) => ({ tick, value })).sort((a, b) => a.tick - b.tick), param)
  return editPoints(addCurve(song, owner, param), owner, param, (points) => {
    const next = replaceRange(points, param, line[0].tick, line[line.length - 1].tick + 1, line)
    // Derselbe Strich noch einmal ändert nichts.
    const old = new Map(points.map((p) => [p.tick, p]))
    return next.map((p) => { const o = old.get(p.tick); return o && o.value === p.value && !!o.hold === !!p.hold ? o : p })
  })
}
