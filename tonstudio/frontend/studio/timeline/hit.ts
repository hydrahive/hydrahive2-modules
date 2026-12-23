// Welcher Block liegt unter dem Zeiger? Audio-Clips lassen sich noch nicht bearbeiten und zählen nicht. Reine Funktionen.
import { ROW_HEIGHT, ROW_PITCH } from "./layout"
import type { Block, Scene } from "./scene"
import { tickToX, type View } from "./view"

export interface Hit {
  lane: number
  block: Block
  /** Anfang und Ende lassen sich ziehen. */
  zone: "start" | "end" | "body"
}

const EDGE_PX = 6
/** Schmalere Blöcke haben keine Ränder zum Ziehen, sonst ließen sie sich nicht mehr verschieben. */
const MIN_EDGES_PX = 4 * EDGE_PX
const MIN_BLOCK_PX = 4

/** `y` zählt ab der ersten Zeile. Bei übereinander liegenden Blöcken gilt der oberste. */
export function hitBlock(scene: Scene, view: View, x: number, y: number): Hit | null {
  const lane = Math.floor(y / ROW_PITCH)
  if (y < 0 || y - lane * ROW_PITCH >= ROW_HEIGHT) return null
  const block = scene.lanes[lane]?.blocks.findLast((b) => {
    const left = tickToX(view, b.start)
    return b.notes && x >= left && x < Math.max(left + MIN_BLOCK_PX, tickToX(view, b.end))
  })
  if (!block) return null
  const left = tickToX(view, block.start)
  const right = tickToX(view, block.end)
  const edges = right - left >= MIN_EDGES_PX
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
    ? lane.blocks.filter((b) => b.notes && b.start < to && b.end > from).map((b) => b.id) : []))
