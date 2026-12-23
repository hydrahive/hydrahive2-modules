// Eingeklappte Gruppen des offenen Songs. Das merkt sich der Browser, im Song steht es nicht.
import { create } from "zustand"
import { recall, remember } from "./memory"
import { select, selected } from "./selection"
import { useStudio } from "./store"

const NONE: ReadonlySet<string> = new Set()
export const useFolds = create<{ ids: ReadonlySet<string> }>()(() => ({ ids: NONE }))
export const folded = (): ReadonlySet<string> => useFolds.getState().ids

function load(songId: string | undefined): void {
  let ids: unknown = null
  try {
    ids = songId ? JSON.parse(recall(`folds-${songId}`) || "[]") : null
  } catch {
    // Unlesbares gilt als leer
  }
  useFolds.setState({ ids: Array.isArray(ids) && ids.length > 0 ? new Set(ids.filter((x) => typeof x === "string")) : NONE })
}

/** Klappt eine Gruppe ein oder aus. Ihre Blöcke sind danach nicht mehr ausgewählt, sonst träfe Entf kaum Sichtbares. */
export function fold(id: string, closed: boolean): void {
  const { song } = useStudio.getState()
  if (!song || folded().has(id) === closed) return
  const known = new Set(song.groups?.map((g) => g.id))
  const ids = new Set([...folded()].filter((x) => x !== id && known.has(x)))
  if (closed) ids.add(id)
  useFolds.setState({ ids })
  remember(`folds-${song.id}`, JSON.stringify([...ids]))
  if (!closed) return
  const hidden = new Set(song.tracks.flatMap((t) => (t.group === id && t.kind === "midi" ? t.parts.map((p) => p.id) : [])))
  select([...selected()].filter((x) => !hidden.has(x)))
}

load(useStudio.getState().song?.id)
useStudio.subscribe(({ song }, { song: before }) => { if (song?.id !== before?.id) load(song?.id) })
