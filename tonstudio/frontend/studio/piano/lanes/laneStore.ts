// Welche Leiste offen ist und womit man zeichnet, gemerkt je Browser. Gehört nicht zum Song.
import { create } from "zustand"
import { recall, remember } from "../../memory"
import { laneOf, VELOCITY_LANE, type LaneId } from "./laneModel"

export const LANE_SHAPES = ["free", "line", "curve", "erase"] as const
export type LaneShape = (typeof LANE_SHAPES)[number]
export const BEND_START = 50

interface LaneState {
  /** Gewünscht und gemerkt */
  open: boolean
  /** Von Hand geöffnet, obwohl für die Noten wenig bleibt. Gilt nur bis zum Neuladen. */
  forced: boolean
  /** Es ist genug Platz. */
  fits: boolean
  id: LaneId
  shape: LaneShape
  /** Biegung der Kurve von −100 bis 100 */
  bend: number
  /** Letzter Wert bleibt über das Ende des Blocks hinaus stehen. */
  hold: boolean
}

const startId = recall("lane-kind")
const startBend = Number(recall("lane-bend") || BEND_START)
export const useLane = create<LaneState>()(() => ({
  open: recall("lane") !== "closed", forced: false, fits: false,
  id: laneOf(startId) ? startId : VELOCITY_LANE,
  shape: LANE_SHAPES.find((s) => s === recall("lane-shape")) ?? "free",
  bend: Math.abs(startBend) <= 100 ? startBend : BEND_START,
  hold: false,
}))

export const isLaneShown = ({ open, forced, fits }: LaneState): boolean => open && (fits || forced)

export function toggleLane(): void {
  const now = useLane.getState()
  const open = !isLaneShown(now)
  useLane.setState({ open, forced: open && !now.fits })
  remember("lane", open ? "open" : "closed")
}
export function pickLane(id: LaneId): void {
  useLane.setState({ id })
  remember("lane-kind", id)
}
export function pickShape(shape: LaneShape): void {
  useLane.setState({ shape })
  remember("lane-shape", shape)
}
export function setBend(bend: number): void {
  useLane.setState({ bend })
  remember("lane-bend", `${bend}`)
}
export const setHold = (hold: boolean): void => useLane.setState({ hold })
