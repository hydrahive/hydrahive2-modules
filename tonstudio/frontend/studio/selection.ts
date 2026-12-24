// Ausgewählte Blöcke und Audio-Clips. Sie gehören nicht zum Song und nicht in den Verlauf. Verschwindet ein Block (Rückgängig, Löschen,
// anderer Song), fällt er auch hier heraus.
import { create } from "zustand"
import { isStatePart } from "../edit/seamState"
import { useStudio } from "./store"

const NONE: ReadonlySet<string> = new Set()
export const useSelection = create<{ ids: ReadonlySet<string> }>()(() => ({ ids: NONE }))
export const selected = (): ReadonlySet<string> => useSelection.getState().ids

/** Stand-Blöcke des Songablaufs sind unsichtbar und lassen sich nicht auswählen. */
function partIds(): string[] {
  const { song } = useStudio.getState()
  return song?.tracks.flatMap((t) => (t.kind === "midi" ? t.parts.filter((p) => !isStatePart(song.patterns, p)).map((p) => p.id) : t.clips.map((c) => c.id))) ?? []
}

/** Wählt genau diese Blöcke. IDs, die es im Song nicht gibt, bleiben draußen. */
export function select(ids: Iterable<string>): void {
  const wanted = new Set(ids)
  const next = wanted.size > 0 ? new Set(partIds().filter((id) => wanted.has(id))) : NONE
  const now = selected()
  if (next.size !== now.size || [...next].some((id) => !now.has(id))) useSelection.setState({ ids: next })
}

export const selectAll = (): void => select(partIds())

useStudio.subscribe(({ song }, { song: before }) => {
  if (song === before || selected().size === 0) return
  // Blöcke heißen in jedem Song „b1“, „b2“ …: Beim Songwechsel darf nichts stehen bleiben.
  if (song?.id !== before?.id) select([])
  else if (song?.tracks !== before?.tracks) select(selected())
})
