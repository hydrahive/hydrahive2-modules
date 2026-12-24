// Filter für Ereignisse: Art, Tonhöhe, Wert. Reine Funktionen für Listen- und Logical-Editor.
import type { Pattern } from "../types"
import { isNoteEvent, kindOf, readField, type EventKind, type SongEvent } from "./eventFields"
import type { EventChoice } from "./eventList"

/** „cc7“ ist nur dieser Regler, „cc“ sind alle. */
export type KindFilter = "all" | EventKind | `cc${number}`

export interface EventFilter {
  kind: KindFilter
  /** `null`: ohne Grenze. Eine Tonhöhe haben nur Noten: Mit Grenze fällt alles andere weg. */
  pitchFrom: number | null
  pitchTo: number | null
  /** Wie `readField`: das Tonhöhenrad zählt um 0 */
  valueFrom: number | null
  valueTo: number | null
}
export const NO_FILTER: EventFilter = { kind: "all", pitchFrom: null, pitchTo: null, valueFrom: null, valueTo: null }

const within = (value: number, from: number | null, to: number | null) => (from === null || value >= from) && (to === null || value <= to)

export function matchesFilter(x: SongEvent, { kind, pitchFrom, pitchTo, valueFrom, valueTo }: EventFilter): boolean {
  if (kind !== "all" && kind !== kindOf(x) && !(x[1] === "cc" && kind === `cc${x[2]}`)) return false
  if ((pitchFrom !== null || pitchTo !== null) && !(isNoteEvent(x) && within(x[2], pitchFrom, pitchTo))) return false
  return within(readField(x, "value")!, valueFrom, valueTo)
}

export const isFiltering = (filter: EventFilter): boolean => (Object.keys(NO_FILTER) as (keyof EventFilter)[]).some((k) => filter[k] !== NO_FILTER[k])

/** `only`: nur diese. Ohne Filter kommt dieselbe Liste zurück. */
export function filterEvents(list: readonly SongEvent[], filter: EventFilter, only: EventChoice | null = null): readonly SongEvent[] {
  return only === null && !isFiltering(filter) ? list : list.filter((x) => (only === null || only.has(x)) && matchesFilter(x, filter))
}

/** Reglernummern, die im Pattern vorkommen */
export const controllersIn = ({ events }: Pattern): number[] =>
  [...new Set(events.flatMap((e) => (e[1] === "cc" ? [e[2]] : [])))].sort((a, b) => a - b)
