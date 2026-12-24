// Verlauf einer Automations-Kurve als reine Rechnung über ihre Punkte: Wert an einer Stelle, Ausschnitt ersetzen, gezeichneten
// Strich ausdünnen. Eingesetzte Randpunkte sorgen dafür, dass sich außerhalb des Ausschnitts nichts ändert.
import { AUTOMATION, type AutomationParam, type AutomationPoint } from "./automationModel"
import { MAX_TICK } from "./limits"

type Points = readonly AutomationPoint[]

/** Index des letzten Punkts bis `tick`, -1 vor dem ersten */
export function indexAt(points: Points, tick: number): number {
  let [low, high] = [0, points.length]
  while (low < high) {
    const mid = (low + high) >> 1
    if (points[mid].tick <= tick) low = mid + 1
    else high = mid
  }
  return low - 1
}

/** Wert der Kurve an einer Stelle, auch zwischen zwei Ticks. Ohne Punkte `NaN` */
export function valueAt(points: Points, tick: number): number {
  const index = indexAt(points, tick)
  const point = points[Math.max(0, index)]
  if (!point) return NaN
  const next = points[index + 1]
  if (index < 0 || point.hold || !next) return point.value
  return point.value + ((next.value - point.value) * (tick - point.tick)) / (next.tick - point.tick)
}

/** Näher beieinander ist derselbe Wert, der Unterschied kommt vom Rechnen mit Kommazahlen. */
export function nearly(param: AutomationParam): (a: number, b: number) => boolean {
  const [min, max] = AUTOMATION[param]
  return (a, b) => Math.abs(a - b) <= (max - min) * 1e-6
}

/**
 * Ersetzt alle Punkte von `from` bis vor `to` durch `middle`. Davor und ab `to` behält die Kurve ihren Verlauf, dafür
 * kommen Randpunkte dazu, wo es sie braucht. Ohne `middle` läuft der Wert dazwischen gerade.
 */
export function replaceRange(points: Points, param: AutomationParam, from: number, to: number, middle: Points): AutomationPoint[] {
  const same = nearly(param)
  const before = points.filter((p) => p.tick < from)
  const after = points.filter((p) => p.tick >= to)
  const left: AutomationPoint[] = from > 0 && before.at(-1)?.tick !== from - 1 ? [{ tick: from - 1, value: valueAt(points, from - 1), ...(middle.length > 0 && { hold: true }) }] : []
  const running = points[indexAt(points, to)]
  const right: AutomationPoint[] = to <= MAX_TICK && after[0]?.tick !== to ? [{ tick: to, value: valueAt(points, to), ...(running?.hold && { hold: true }) }] : []
  // Der Verlauf ist zwischen Punkten gerade: Stimmt er an den Enden der Randstücke, stimmt er überall.
  const checks = [...(from > 0 ? [from - 1] : []), ...(to <= MAX_TICK ? [to, Math.max(to, (after.find((p) => p.tick > to)?.tick ?? to) - 1)] : [])]
  const build = (l: AutomationPoint[], r: AutomationPoint[]) => [...before, ...l, ...middle, ...r, ...after]
  const holds = (list: AutomationPoint[]) => list.length > 0 && checks.every((tick) => same(valueAt(list, tick), valueAt(points, tick)))
  for (const list of [build([], []), build(left, []), build([], right)]) if (holds(list)) return list
  return build(left, right)
}

/** Größte Abweichung eines ausgedünnten Strichs, als Anteil am Reglerweg */
const TOLERANCE = 0.004
/** Stelle auf dem Reglerweg, 0 bis 1. Frequenzen, Zeiten und Verhältnisse beginnen über 0 und laufen logarithmisch. */
function placeOf(param: AutomationParam): (value: number) => number {
  const [min, max] = AUTOMATION[param]
  return min > 0 ? (v) => Math.log(v / min) / Math.log(max / min) : (v) => (v - min) / (max - min)
}

/** Lässt Punkte weg, die fast auf der Geraden zwischen ihren Nachbarn liegen (Douglas-Peucker). Anfang und Ende bleiben. */
export function thin(points: Points, param: AutomationParam): AutomationPoint[] {
  const place = placeOf(param)
  const kept = new Set([0, points.length - 1])
  const open: [number, number][] = [[0, points.length - 1]]
  for (let span = open.pop(); span; span = open.pop()) {
    const [a, b] = span
    let [worst, most] = [-1, TOLERANCE]
    for (let i = a + 1; i < b; i++) {
      const off = Math.abs(place(valueAt([points[a], points[b]], points[i].tick)) - place(points[i].value))
      if (off > most) [worst, most] = [i, off]
    }
    if (worst < 0) continue
    kept.add(worst)
    open.push([a, worst], [worst, b])
  }
  return points.filter((_, i) => kept.has(i))
}
