// Punkte auf dem Papier und ihre Bedeutung: Songstelle, System und Stufe, hin und zurück. Ohne React.
import { barIndex, type ScoreBar } from "../../score/bars"
import { lineAt, songAt, spotAt } from "../../score/layout"
import type { SongScore } from "../../score/songScore"
import { SPLIT_PITCH } from "../../score/spelling"
import { ledgers, lowestLine, staffAt, stageAt, stageY, type StaffInfo } from "../../score/staves"
import type { Drawn } from "./sheetPage"

export interface Paper {
  pages: readonly Drawn[]
  score: SongScore | null
}
export interface PaperPoint {
  tick: number
  /** System, gezählt über alle Spuren */
  row: number
  staff: StaffInfo
  stage: number
  /** Abstand zu den Notenlinien, in Stufen */
  off: number
  /** Zeile auf dem Papier */
  line: string
}
/** Kopf einer Vorschau in Pixeln auf dem Papier */
export interface GhostHead {
  x: number
  y: number
  /** Abstand zweier Notenlinien */
  gap: number
  /** Höhe der Hilfslinien */
  ledgers: number[]
}

const NEAR = 4

/** `hold`: Beim Ziehen gelten nur die Systeme dieser Spur, und die Zeile wechselt erst, wenn die Maus in den Linien einer anderen steht. */
export function pointAt({ pages, score }: Paper, x: number, y: number, hold?: { trackId: string; line: string }): PaperPoint | null {
  let page = pages.find((p) => y < p.top + p.height) ?? pages.at(-1), line = page?.layout ? lineAt(page.layout, y - page.top) : 0
  const inside = page?.layout?.lines[line]
  if (hold && page && !(inside && y - page.top >= inside.top && y - page.top <= inside.bottom)) {
    const [from, own] = hold.line.split(" ").map(Number)
    page = pages.find((p) => p.range.from === from) ?? page
    line = page.range.from === from ? own : line
  }
  const layout = page?.layout, here = layout?.lines[line]
  if (!page || !layout || !here?.staves || !score) return null
  const { staves } = page
  const rows = here.staves.map((_, row) => row).filter((row) => staves[row] && (!hold || staves[row].trackId === hold.trackId))
  if (rows.length === 0) return null
  const boxes = here.staves, row = rows[staffAt(rows.map((r) => boxes[r]), y - page.top)]
  const tick = songAt(layout, page.bars, page.range.from, x, here.top, NEAR)
  const staff = staves[row], stage = stageAt(boxes[row], staff.clef, y - page.top), low = lowestLine(staff.clef)
  return tick === null ? null : { tick, row, staff, stage, off: Math.max(low - stage, stage - low - 8, 0), line: `${page.range.from} ${line}` }
}

/** Wo eine Note an dieser Stelle stünde. `null`: Das Blatt ist noch nicht gezeichnet. */
export function placeOf({ pages, score }: Paper, tick: number, row: number, stage: number): GhostHead | null {
  const page = pages.find((p) => tick >= p.bars[p.range.from].start && tick < p.bars[p.range.to - 1].end), layout = page?.layout
  const spot = page && layout ? spotAt(layout, page.bars, page.range.from, tick) : null
  const box = spot && layout?.lines[spot.line].staves?.[row], staff = page?.staves[row]
  if (!page || !spot || !box || !staff || staff.trackId !== score?.staves[row]?.trackId) return null
  const at = (s: number) => page.top + stageY(box, staff.clef, s)
  return { x: spot.x, y: at(stage), gap: box.gap, ledgers: ledgers(stage, staff.clef).map(at) }
}

/** System, in dem dieser Ton der Spur steht */
export function rowOf({ staves }: SongScore, trackId: string, pitch: number): number {
  const first = staves.findIndex((s) => s.trackId === trackId)
  return staves[first + 1]?.trackId === trackId && pitch < SPLIT_PITCH ? first + 1 : first
}

/** Nächster Rasterpunkt im selben Takt */
export function snapTick(bars: readonly ScoreBar[], tick: number, step: number): number {
  const { start, end } = bars[barIndex(bars, tick)], last = Math.ceil((end - start) / step) - 1
  return start + Math.min(last, Math.max(0, Math.round((tick - start) / step))) * step
}
