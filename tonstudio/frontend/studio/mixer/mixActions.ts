// Befehle für Mix-Stände und ihren Vergleich. Gerechnet wird in edit/mixes.ts und compare.ts.
import { applyMix, deleteMix, overwriteMix, renameMix, saveMix } from "../../edit/mixes"
import type { Mix } from "../../edit/mixModel"
import type { Song } from "../../types"
import { editSong } from "../blockActions"
import { grab } from "../history"
import { attachSettle, useStudio } from "../store"
import { beginCompare, type Compare, isSet, leaveCompare, turnCompare, type Side } from "./compare"

const mixOf = (song: Song | null, id: string) => song?.mixes?.find((m) => m.id === id)
/** Merkt den Stand als geladen. Passte er nicht in die Grenzen, ist er nicht eingestellt. */
function remember(id: string | undefined): void {
  const { song, mixing } = useStudio.getState()
  const mix = song && id ? mixOf(song, id) : undefined
  if (song && mix && isSet(song, mix)) useStudio.setState({ mixing: { ...mixing, loaded: mix.id } })
}

export function storeMix(name: string): void {
  const before = useStudio.getState().song?.mixes?.length ?? 0
  editSong("mix_save", (s) => saveMix(s, name))
  const mixes = useStudio.getState().song?.mixes ?? []
  if (mixes.length > before && !useStudio.getState().mixing.compare) remember(mixes[mixes.length - 1].id)
}
export function loadMix(id: string): void {
  editSong("mix_load", (s) => applyMix(s, id))
  remember(id)
}
export function replaceMix(id: string): void {
  editSong("mix_overwrite", (s) => overwriteMix(s, id))
  remember(id)
}
export const nameMix = (id: string, name: string): void => editSong("mix_rename", (s) => renameMix(s, id, name))
export const dropMix = (id: string): void => editSong("mix_delete", (s) => deleteMix(s, id))

/** Vergleicht den jetzigen Mix mit einem Stand. */
export function startCompare(b: string): void {
  const { song, mixing } = useStudio.getState()
  if (song && !mixing.compare) useStudio.setState({ mixing: beginCompare(song, mixing, b) })
}
function turn(to: Partial<Pick<Compare, Side | "side">>): void {
  const { song, mixing } = useStudio.getState()
  if (!song || !mixing.compare) return
  grab(-1)          // Drehen vor und nach dem Umschalten sind zwei Schritte
  editSong("mix_compare", (s) => turnCompare(s, mixing, to).song, undefined, () => turnCompare(song, mixing, to).mixing)
}
export const hearSide = (side: Side): void => { if (useStudio.getState().mixing.compare?.side !== side) turn({ side }) }
export const switchSide = (): void => turn({ side: useStudio.getState().mixing.compare?.side === "a" ? "b" : "a" })
export const pickSide = (side: Side, choice: string): void => turn({ [side]: choice })

attachSettle(() => {
  const { song, mixing } = useStudio.getState()
  if (song && mixing.compare) useStudio.getState().change("mix_compare", (s) => leaveCompare(s, mixing.compare!), undefined, () => ({ loaded: mixing.compare!.loaded, compare: null }))
})

/** „Mix 3“: die erste freie Nummer ab der Zahl der Stände */
export function freeName(mixes: readonly Mix[], name: (n: number) => string): string {
  const taken = new Set(mixes.map((m) => m.name))
  let n = mixes.length + 1
  while (taken.has(name(n))) n++
  return name(n)
}
/** Heute nur die Uhrzeit, sonst mit Datum */
export function whenText(createdAt: string, language: string, today = new Date()): string {
  const at = new Date(createdAt)
  if (Number.isNaN(at.getTime())) return ""
  const time: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" }
  return at.toDateString() === today.toDateString() ? at.toLocaleTimeString(language, time) : at.toLocaleString(language, { day: "2-digit", month: "2-digit", year: "2-digit", ...time })
}
