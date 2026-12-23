// Gewählte Zeile und Zustand der Leiste darunter, die Leiste gemerkt je Browser. Gehört nicht zum Song.
import { create } from "zustand"
import { recall, remember } from "../memory"
import { LANE_KINDS, type LaneKind } from "./laneModel"

interface BeatLaneState {
  /** Tonhöhe der gewählten Zeile. Gibt es sie im Block nicht, gilt die erste. */
  pitch: number | null
  kind: LaneKind
  /** Von Hand auf- oder zugeklappt. `null`: offen, solange darüber vier Zeilen Platz haben */
  open: boolean | null
}

const openThen = recall("beat-lane")
export const useBeatLane = create<BeatLaneState>()(() => ({
  pitch: null,
  kind: LANE_KINDS.find((k) => k === recall("beat-lane-kind")) ?? "velocity",
  open: openThen === "" ? null : openThen === "open",
}))

export const pickRow = (pitch: number): void => useBeatLane.setState({ pitch })
export function pickKind(kind: LaneKind): void {
  useBeatLane.setState({ kind })
  remember("beat-lane-kind", kind)
}
export function openLane(open: boolean): void {
  useBeatLane.setState({ open })
  remember("beat-lane", open ? "open" : "closed")
}
