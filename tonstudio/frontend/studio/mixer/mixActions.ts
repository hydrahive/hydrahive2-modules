// Mix-Stände sichern, laden und anhören. Gerechnet wird in edit/mixes.ts. Beim Vergleichen ändert sich nur, was zu hören ist:
// Der Song, sein Verlauf und das Speichern bleiben unberührt, der jetzige Mix kann also nie verloren gehen.
import { create } from "zustand"
import { applyMix, applySnapshot, deleteMix, matchingMix, mixNow, overwriteMix, renameMix, saveMix } from "../../edit/mixes"
import type { Mix } from "../../edit/mixModel"
import type { Song } from "../../types"
import { editSong, useEditNotice } from "../blockActions"
import { resend, setOtherMix } from "../player"
import { useStudio } from "../store"

/** Wahl „Jetziger Mix“. Eine ID ist nie leer. */
export const NOW = ""
export type Side = "a" | "b"
interface MixState {
  /** Zuletzt geladener oder gesicherter Stand */
  loaded: string | null
  /** Auf jedem Platz `NOW` oder die ID eines Stands */
  a: string
  b: string
  /** Diese Seite ist zu hören. `null`: Keine davon, sondern der jetzige Mix. */
  side: Side | null
}
const START: MixState = { loaded: null, a: NOW, b: NOW, side: "a" }
export const useMixes = create<MixState>()(() => START)
const set = useMixes.setState

const mixOf = (song: Song | null, id: string | null): Mix | undefined => song?.mixes?.find((m) => m.id === id)
/** Der Stand, der gerade statt des jetzigen Mix zu hören ist */
export const heardMix = (song: Song | null, state: MixState): Mix | undefined => mixOf(song, state.side && state[state.side])

/** Der eingestellte Stand, bei mehreren gleichen der zuletzt geladene. `changed`: Seit dem Laden wurde etwas verstellt. */
export function currentMix(song: Song, loaded: string | null): { mix: Mix; changed: boolean } | null {
  const last = mixOf(song, loaded)
  if (last && matchingMix({ ...song, mixes: [last] })) return { mix: last, changed: false }
  const mix = matchingMix(song) ?? last
  return mix ? { mix, changed: mix === last } : null
}

export function storeMix(name: string): void {
  const before = useStudio.getState().song?.mixes
  editSong("mix_save", (s) => saveMix(s, name))
  const { song } = useStudio.getState()
  if (song?.mixes && song.mixes !== before) set({ loaded: song.mixes[song.mixes.length - 1].id })
}
export function loadMix(id: string): void {
  editSong("mix_load", (s) => applyMix(s, id))
  const { song } = useStudio.getState()
  if (song && currentMix(song, id)?.changed === false) set({ loaded: id })
}
export function replaceMix(id: string): void {
  editSong("mix_overwrite", (s) => overwriteMix(s, id))
  set({ loaded: id })
}
export const nameMix = (id: string, name: string): void => { if (name.trim()) editSong("mix_rename", (s) => renameMix(s, id, name)) }
export const dropMix = (id: string): void => editSong("mix_delete", (s) => deleteMix(s, id))

// --- Anhören ---

/** Passt der Stand nicht in die Grenzen, klingt der Song weiter wie zuvor. */
function apply(song: Song, mix: Mix): Song {
  try { return applySnapshot(song, mix) } catch { return song }
}
let playing: Mix | undefined
/** Gibt dem Transport den gewählten Mix. Klingt er schon, geschieht nichts. */
function hear(): void {
  const mix = heardMix(useStudio.getState().song, useMixes.getState())
  if (mix === playing) return
  const { song } = useStudio.getState()
  if (song && mix) {
    try { applySnapshot(song, mix) } catch (error) {          // passt nicht in die Grenzen: sagen, statt still den jetzigen Mix zu spielen
      useEditNotice.setState({ error })
      return hearNow()
    }
  }
  playing = mix
  setOtherMix(mix ? (song) => apply(song, mix) : null)
  resend()
}
useMixes.subscribe(hear)

export const hearSide = (side: Side): void => set({ side })
export const pickSide = (side: Side, choice: string): void => set({ [side]: choice })
/** Zurück zum jetzigen Mix. Die Wahl auf beiden Plätzen bleibt. */
export function hearNow(): void {
  const { a, b } = useMixes.getState()
  set({ side: a === NOW ? "a" : b === NOW ? "b" : null })
}
/** Das Feld geht auf: links der jetzige Mix, rechts der zuletzt geladene Stand oder sonst der neueste. */
export function beginCompare(): void {
  const { song } = useStudio.getState()
  const { loaded } = useMixes.getState()
  const mixes = song?.mixes ?? []
  const now = song && currentMix(song, loaded)
  // Ein Stand, der genau so eingestellt ist, wäre kein Vergleich.
  const other = now?.changed ? now.mix : mixes.findLast((m) => m !== now?.mix)
  set({ a: NOW, b: (other ?? mixes[mixes.length - 1])?.id ?? NOW, side: "a" })
}
/** Der gehörte Stand wird zum jetzigen Mix. Rückgängig holt den bisherigen zurück. */
export function keepHeard(): void {
  const mix = heardMix(useStudio.getState().song, useMixes.getState())
  if (!mix) return
  loadMix(mix.id)
  hearNow()
}

useStudio.subscribe(({ song }, { song: before }) => {
  if (song === before) return
  if (song?.id !== before?.id) return set(START)
  const state = useMixes.getState()
  const gone = (id: string) => id !== NOW && !mixOf(song, id)
  if (gone(state.a) || gone(state.b)) set({ ...(gone(state.a) && { a: NOW }), ...(gone(state.b) && { b: NOW }) })
  if (!song || !before || !playing) return
  // Wer am Mischpult dreht, will es hören: zurück zum jetzigen Mix. Noten und Blöcke lassen den Vergleich in Ruhe.
  if (!matchingMix({ ...song, mixes: [{ id: "now", name: "", created_at: "", ...mixNow(before) }] })) hearNow()
  else hear()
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
