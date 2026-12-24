// Welche Kurve der Reiter „Automation“ zeigt und welche Punkte gewählt sind. Gehört nicht zum Song und nicht in den Verlauf.
import { create } from "zustand"
import type { AutomationCurve, AutomationParam, AutomationPoint } from "../../edit/automationModel"
import type { AutomationOwner } from "../../edit/automation"
import type { Song } from "../../types"
import { pickLower, useLower } from "../lowerStore"
import { select, useSelection } from "../selection"
import { useStudio } from "../store"
import { chosenTrack, chooseTrack, useTrackChoice } from "../trackChoice"
import { isWide } from "../wide"

export const CURVE_TOOLS = ["points", "pen", "frame"] as const
export type CurveToolName = (typeof CURVE_TOOLS)[number]

interface AutomationState {
  /** Gruppe oder Summe. `null`: Es gilt die gewählte Spur. */
  owner: AutomationOwner | null
  param: AutomationParam
  tool: CurveToolName
  /** Stellen der gewählten Punkte, eine je Tick ist ihr Schlüssel */
  chosen: ReadonlySet<number>
}
const NONE: ReadonlySet<number> = new Set()
export const useAutomation = create<AutomationState>()(() => ({ owner: null, param: "gain_db", tool: "points", chosen: NONE }))
const set = useAutomation.setState

/** Punkte und Blöcke sind nie zugleich ausgewählt: So ist immer klar, wen Entf meint. */
export const choosePoints = (ticks: Iterable<number>): void => {
  const chosen = new Set(ticks)
  if (chosen.size > 0) select([])
  if (chosen.size > 0 || useAutomation.getState().chosen.size > 0) set({ chosen })
}
export const pickTool = (tool: CurveToolName): void => set({ tool })
export const pickParam = (param: AutomationParam): void => set({ param, chosen: NONE })
/** Eine Spur wird überall gewählt, auch in Spurliste und Inspektor. */
export function pickOwner(owner: AutomationOwner): void {
  if (owner.kind === "track") chooseTrack(owner.id)
  set({ owner: owner.kind === "track" ? null : owner, chosen: NONE })
}

/** Gezeigter Kanalzug. Gibt es die Gruppe nicht mehr, gilt die gewählte Spur, ohne Spuren die Summe. */
export function targetOf(song: Song, owner: AutomationOwner | null, trackId: string | null): AutomationOwner {
  if (owner?.kind === "master" || (owner?.kind === "group" && song.groups?.some((g) => g.id === owner.id))) return owner
  const track = chosenTrack(song, trackId)
  return track ? { kind: "track", id: track.id } : { kind: "master" }
}
/** An der Summe gibt es nur die Lautstärke. */
export const paramAt = (owner: AutomationOwner, param: AutomationParam): AutomationParam => (owner.kind === "master" ? "gain_db" : param)
export const ownerKey = (owner: AutomationOwner): string => `${owner.kind} ${owner.kind === "master" ? "" : owner.id}`

const EMPTY: AutomationPoint[] = []
/** Gewählte Punkte, die es noch gibt */
export const chosenOf = (curve: AutomationCurve | undefined, chosen: ReadonlySet<number>): AutomationPoint[] =>
  (curve && chosen.size > 0 ? curve.points.filter((p) => chosen.has(p.tick)) : EMPTY)

/** Öffnet den Reiter mit genau dieser Kurve. Die Tasten gelten danach dort. */
export function openCurve(owner: AutomationOwner, param: AutomationParam): void {
  pickOwner(owner)
  pickParam(param)
  pickLower("automation")
  useLower.setState({ focus: isWide() })
}

useSelection.subscribe(({ ids }) => { if (ids.size > 0) choosePoints([]) })
// Eine andere Spur gewählt: Der Reiter geht mit.
useTrackChoice.subscribe(({ id }, { id: before }) => { if (id !== before) set({ owner: null, chosen: NONE }) })
useStudio.subscribe(({ song }, { song: before }) => { if (song?.id !== before?.id) set({ owner: null, param: "gain_db", chosen: NONE }) })
