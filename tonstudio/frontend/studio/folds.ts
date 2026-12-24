// Eingeklappte Gruppen des offenen Songs. Das merkt sich der Browser, im Song steht es nicht.
import { create } from "zustand"
import { recall, remember } from "./memory"
import { select, selectAll, selected, useSelection } from "./selection"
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
  if (closed) selectShown()
}

/** Ausgewählte Blöcke je eingeklappter Gruppe */
function hidden(): Map<string, string[]> {
  const closed = folded()
  const chosen = selected()
  const found = new Map<string, string[]>()
  if (closed.size === 0 || chosen.size === 0) return found
  for (const t of useStudio.getState().song?.tracks ?? []) {
    if (t.group === undefined || !closed.has(t.group)) continue
    const ids = (t.kind === "midi" ? t.parts : t.clips).filter((x) => chosen.has(x.id)).map((x) => x.id)
    if (ids.length > 0) found.set(t.group, [...(found.get(t.group) ?? []), ...ids])
  }
  return found
}

function selectShown(): void {
  const out = new Set([...hidden().values()].flat())
  if (out.size > 0) select([...selected()].filter((x) => !out.has(x)))
}

/** Alle Blöcke, die zu sehen sind */
export function selectVisible(): void {
  quiet = true
  selectAll()
  selectShown()
  quiet = false
}

/** Eingefügt oder verschoben landen Blöcke auch in eingeklappten Gruppen. Dann geht die Gruppe auf. */
let quiet = false
function reveal(): void {
  if (!quiet) for (const id of hidden().keys()) fold(id, false)
}
useSelection.subscribe(reveal)

load(useStudio.getState().song?.id)
useStudio.subscribe(({ song }, { song: before }) => {
  if (song?.id !== before?.id) load(song?.id)
  else if (song?.tracks !== before?.tracks) reveal()
})
