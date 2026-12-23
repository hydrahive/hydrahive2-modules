// Leisten für Akkorde, Tempo und Takt: welche es gibt, was gerade ausgewählt und offen ist, und wie Einträge heißen.
// Ein Eintrag hat keine ID, seine Stelle ist der Schlüssel (edit/points.ts).
import { create } from "zustand"
import { NO_CHORD } from "../edit/arrange"
import type { SignaturePoint, Song, TempoPoint } from "../types"
import { recall, remember } from "./memory"
import type { Place } from "./Menu"
import { useStudio } from "./store"

export const STRIPS = ["chords", "tempo", "signature"] as const
export type StripKind = (typeof STRIPS)[number]
export type StripPoint = Song["chords"][number] | TempoPoint | SignaturePoint
export type StripPoints = Pick<Song, "chords" | "tempo_map" | "signature_map">

export interface Spot {
  kind: StripKind
  tick: number
}

interface StripState {
  open: boolean
  selected: Spot | null
  /** Eintrag, der gerade getippt wird, auch ein neuer */
  editing: Spot | null
  /** `point`: Das Menü gehört einem Eintrag, sonst der leeren Stelle. */
  menu: (Spot & { point: boolean; place: Place }) | null
  /** Dialog „Akkorde erkennen“ */
  detecting: boolean
}

const IDLE = { selected: null, editing: null, menu: null, detecting: false }
export const useStrips = create<StripState>()(() => ({ open: recall("strips") !== "off", ...IDLE }))

export function toggleStrips(): void {
  const open = !useStrips.getState().open
  remember("strips", open ? "on" : "off")
  useStrips.setState({ open, ...IDLE })
}

useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id !== before?.id) useStrips.setState(IDLE)
})

/** Einträge einer Leiste, aufsteigend, solange der Song sie so führt */
export const pointsOf = (points: StripPoints, kind: StripKind): readonly StripPoint[] =>
  kind === "chords" ? points.chords : kind === "tempo" ? points.tempo_map : points.signature_map

export const pointAt = (points: StripPoints, { kind, tick }: Spot): StripPoint | undefined =>
  pointsOf(points, kind).findLast((p) => p.tick === tick)

/** Sprache der Beschriftung */
export interface Words {
  language: string
  /** Steht für „N.C.“ */
  noChord: string
}

/** So steht ein Eintrag auf der Leiste und im Eingabefeld. Akkordnamen sind Fremdtext. */
export function pointText(point: StripPoint, { language, noChord }: Words): string {
  if ("name" in point) return point.name === NO_CHORD ? noChord : point.name
  if ("bpm" in point) return point.bpm.toLocaleString(language, { maximumFractionDigits: 2, useGrouping: false })
  return `${point.num}/${point.den}`
}
