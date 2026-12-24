// Welcher Block oder Audio-Clip liegt unter dem Zeiger? Reine Funktionen.
import { handleX, MIN_EDGES_PX } from "./drawClip"
import { ROW_HEIGHT, ROW_PITCH } from "./layout"
import type { Block, Scene } from "./scene"
import { tickToX, type View } from "./view"

export interface Hit {
  lane: number
  block: Block
  /** Anfang und Ende lassen sich ziehen, bei Clips auch die Griffe der Blenden oben. */
  zone: "start" | "end" | "body" | "fadeIn" | "fadeOut"
}

const EDGE_PX = 6
/** So weit neben dem Griff einer Blende zählt noch, und so hoch ist er. */
const HANDLE_REACH_PX = 7
const HANDLE_HEIGHT_PX = 12
const MIN_BLOCK_PX = 4

/** `y` zählt ab der ersten Zeile. Bei übereinander liegenden Blöcken gilt der oberste. */
export function hitBlock(scene: Scene, view: View, x: number, y: number): Hit | null {
  const lane = Math.floor(y / ROW_PITCH)
  if (y < 0 || y - lane * ROW_PITCH >= ROW_HEIGHT) return null
  const block = scene.lanes[lane]?.blocks.findLast((b) => {
    const left = tickToX(view, b.start)
    return x >= left && x < Math.max(left + MIN_BLOCK_PX, tickToX(view, b.end))
  })
  if (!block) return null
  const left = tickToX(view, block.start)
  const right = tickToX(view, block.end)
  // Schmalere Blöcke haben keine Ränder zum Ziehen, sonst ließen sie sich nicht mehr verschieben.
  const edges = right - left >= MIN_EDGES_PX
  if (block.clip && edges && y - lane * ROW_PITCH < HANDLE_HEIGHT_PX) {
    const [a, b] = (["fadeIn", "fadeOut"] as const).map((side) => Math.abs(x - handleX(view, block, side)))
    if (Math.min(a, b) <= HANDLE_REACH_PX) return { lane, block, zone: a <= b ? "fadeIn" : "fadeOut" }
  }
  return { lane, block, zone: edges && x < left + EDGE_PX ? "start" : edges && x >= right - EDGE_PX ? "end" : "body" }
}

/** Auswahlrahmen: Song-Ticks und Pixel ab der ersten Zeile */
export interface Area {
  from: number
  to: number
  top: number
  bottom: number
}

/** Blöcke, die der Rahmen berührt */
export const blocksIn = (scene: Scene, { from, to, top, bottom }: Area): string[] =>
  scene.lanes.flatMap((lane, i) => (i * ROW_PITCH <= bottom && i * ROW_PITCH + ROW_HEIGHT > top
    ? lane.blocks.filter((b) => b.start < to && b.end > from).map((b) => b.id) : []))
