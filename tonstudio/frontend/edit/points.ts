// Einträge auf der Zeitachse, die bis zum nächsten gelten: Akkorde, Tempo- und Taktwechsel. Sie haben keine ID, ihre
// Stelle ist der Schlüssel. Ändert sich nichts, kommt dieselbe Liste zurück, unberührte Einträge bleiben dieselben Objekte.
import { MAX_TICK } from "./limits"
import { clamp } from "./parts"

interface Point {
  tick: number
}

/** Ganzer Tick im Song, `null` bei unbrauchbaren Angaben */
export const songTick = (tick: number): number | null => (Number.isFinite(tick) ? clamp(Math.round(tick), 0, MAX_TICK) : null)

/** Setzt einen Eintrag. Steht dort schon einer, bekommt er die neuen Werte und behält seine übrigen Felder. */
export function putPoint<T extends Point>(list: T[], point: T): T[] {
  const here = list.filter((p) => p.tick === point.tick)
  const old = here.at(-1)
  if (here.length === 1 && old && (Object.keys(point) as (keyof T)[]).every((k) => old[k] === point[k])) return list
  return [...list.filter((p) => p.tick !== point.tick), { ...old, ...point }].sort((a, b) => a.tick - b.tick)
}

export function removePoint<T extends Point>(list: T[], tick: number): T[] {
  return list.some((p) => p.tick === tick) ? list.filter((p) => p.tick !== tick) : list
}

/** Verschiebt den Eintrag bei `from`. Einer, der am Ziel steht, wird ersetzt. */
export function movePoint<T extends Point>(list: T[], from: number, to: number): T[] {
  const point = list.findLast((p) => p.tick === from)
  if (!point || from === to) return list
  return [...list.filter((p) => p.tick !== from && p.tick !== to), { ...point, tick: to }].sort((a, b) => a.tick - b.tick)
}
