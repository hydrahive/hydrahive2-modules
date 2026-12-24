// Automations-Kurven beim Umbau des Songablaufs (arrange.ts). Jedes Stück behält seinen Verlauf: An seinem Anfang steht der
// Wert, der dort galt, und einen Tick vor seinem Ende der letzte, sonst liefe die Kurve auf das zu, was dahinter folgt.
import type { Song } from "../types"
import { indexAt, nearly, valueAt } from "./automationLine"
import { AUTOMATION, type AutomationCurve, type AutomationParam, type AutomationPoint } from "./automationModel"
import { mapMixes, mixedChannels } from "./mixUpkeep"
import { clamp } from "./parts"

/** Ausschnitt der alten Zeitachse und seine neue Stelle, siehe `arrange.ts` */
interface Placed {
  from: number
  to: number
  at: number
}

function moveCurve(curve: AutomationCurve, placed: readonly Placed[]): AutomationCurve {
  const { points, param } = curve
  const cut = (tick: number) => clamp(valueAt(points, tick, param), ...AUTOMATION[param])
  let out: AutomationPoint[] = []
  for (const { from, to, at } of placed) {
    const inside = points.filter((p) => p.tick >= from && p.tick < to)
    const piece = inside[0]?.tick === from ? inside : [{ tick: from, value: cut(from), ...(points[indexAt(points, from)]?.hold && { hold: true as const }) }, ...inside]
    const last = piece[piece.length - 1]
    if (to !== Infinity && !last.hold && last.tick < to - 1) piece.push({ tick: to - 1, value: cut(to - 1), hold: true })
    for (const p of piece) out.push(at === from ? p : { ...p, tick: p.tick - from + at })
  }
  for (const { from, at } of placed) {
    // Der eigene Anfangspunkt der Kurve bleibt, auch wenn er nichts ändert.
    if (at > 0 || from > 0 || points[0].tick > 0) out = heal(out, at, param)
  }
  return out.length === points.length && out.every((p, i) => p === points[i]) ? curve : { ...curve, points: out }
}

/** Nimmt die Punkte an einer Naht weg, wenn die Kurve ohne sie genauso läuft: So wächst eine geschnittene Schräge wieder zusammen. */
function heal(points: AutomationPoint[], seam: number, param: AutomationParam): AutomationPoint[] {
  const same = nearly(param)
  const next = points.find((p) => p.tick > seam)
  // Dazwischen ist auf dem Reglerweg alles gerade: Stimmen diese Stellen, stimmt der ganze Verlauf.
  const checks = [seam - 1, seam, (next?.tick ?? seam + 2) - 1].filter((tick) => tick >= 0)
  for (const gone of [[seam - 1, seam], [seam], [seam - 1]]) {
    const left = points.filter((p) => !gone.includes(p.tick))
    if (left.length < points.length && checks.every((tick) => same(valueAt(left, tick, param), valueAt(points, tick, param)))) return left
  }
  return points
}

function moved<T extends { automation?: AutomationCurve[] }>(item: T, placed: readonly Placed[]): T {
  if (!item?.automation?.length) return item
  const automation = item.automation.map((c) => moveCurve(c, placed))
  return automation.every((c, i) => c === item.automation![i]) ? item : { ...item, automation }
}

/** Kurven aller Spuren, Gruppen und der Summe an ihre neue Stelle, auch in den Mix-Ständen */
export function moveAutomation(before: Song, placed: readonly Placed[]): Song {
  const song = mapMixes(before, (x) => moved(x, placed))
  const tracks = song.tracks.map((t) => moved(t, placed))
  const groups = song.groups?.map((g) => moved(g, placed))
  const master = moved(song.master, placed)
  const same = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined) => a === b || !!a?.every((x, i) => x === b![i])
  if (same(tracks, song.tracks) && same(groups, song.groups) && master === song.master) return song
  return { ...song, master, tracks: same(tracks, song.tracks) ? song.tracks : tracks, ...(groups && { groups: same(groups, song.groups) ? song.groups : groups }) }
}

type Curved = { automation?: AutomationCurve[] } | undefined
const lastOf = (items: readonly Curved[]): number => items.reduce((last, x) => (x?.automation ?? []).reduce((n, c) => Math.max(n, c.points[c.points.length - 1].tick), last), 0)
/** Letzter Punkt der Kurven, die gerade gelten: Bis dorthin reicht die Zeitachse. */
export const lastCurveTick = (song: Song): number => lastOf([...song.tracks, ...(song.groups ?? []), song.master])
/** Letzter Punkt aller Kurven, auch in den Mix-Ständen: Beim Umbau darf keiner über das Ende geraten. */
export const lastStoredTick = (song: Song): number => Math.max(lastCurveTick(song), lastOf(mixedChannels(song)))
