// Vergleich zweier Mischungen im laufenden Song, als reine Funktionen. Der Zustand liegt im Studio-Speicher und in jedem
// Schritt des Verlaufs: Rückgängig stellt so den Song und den Vergleich gemeinsam zurück.
import { applySnapshot, matchingMix, mixNow, saveMix } from "../../edit/mixes"
import type { Mix, MixSnapshot } from "../../edit/mixModel"
import { copyName } from "../../edit/tracks"
import type { Song } from "../../types"
import type { Step } from "../history"

/** Wahl „Jetziger Mix“. Eine ID ist nie leer. */
export const NOW = ""
export type Side = "a" | "b"

export interface Compare {
  id: number
  /** Der Mix beim Beginn des Vergleichs. Dahin führt „Zurück zum Mix von vorher“. */
  before: MixSnapshot
  /** Zuletzt geladener Stand beim Beginn */
  loaded: string | null
  /** Auf jedem Platz `NOW` oder die ID eines Stands */
  a: string
  b: string
  /** Diese Seite klingt. */
  side: Side
  /** Wahl → ihr Mix samt allem, was daran gedreht wurde, während sie klang. Der Stand selbst bleibt dabei, wie er ist. */
  edited: Record<string, MixSnapshot>
}
export interface Mixing {
  /** Zuletzt geladener oder gesicherter Stand */
  loaded: string | null
  compare: Compare | null
}
export const NO_MIXING: Mixing = { loaded: null, compare: null }

const mixOf = (song: Song, id: string | null): Mix | undefined => song.mixes?.find((m) => m.id === id)
/** Ist dieser Stand gerade genau eingestellt? */
export const isSet = (song: Song, mix: Mix): boolean => matchingMix({ ...song, mixes: [mix] }) !== undefined
/** Der eingestellte Stand, bei mehreren gleichen der zuletzt geladene. `changed`: Seit dem Laden wurde etwas verstellt. */
export function currentMix(song: Song, loaded: string | null): { mix: Mix; changed: boolean } | null {
  const last = mixOf(song, loaded)
  if (last && isSet(song, last)) return { mix: last, changed: false }
  const mix = matchingMix(song) ?? last
  return mix ? { mix, changed: mix === last } : null
}

const originOf = (song: Song, compare: Compare, choice: string): MixSnapshot => (choice === NOW ? undefined : mixOf(song, choice)) ?? compare.before
const snapshotOf = (song: Song, compare: Compare, choice: string): MixSnapshot => compare.edited[choice] ?? originOf(song, compare, choice)
const sameMix = (a: Song, b: Song) => applySnapshot(a, mixNow(b)) === a

let count = 0
/** Beginnt auf A mit dem jetzigen Mix. Am Klang ändert sich noch nichts. */
export const beginCompare = (song: Song, { loaded }: Mixing, b: string): Mixing =>
  ({ loaded, compare: { id: ++count, before: mixNow(song), loaded, a: NOW, b, side: "a", edited: {} } })

/** Andere Seite oder andere Wahl auf einem Platz. Was an der Seite gedreht wurde, die bisher klang, bleibt bei ihr. */
export function turnCompare(song: Song, mixing: Mixing, to: Partial<Pick<Compare, Side | "side">>): { song: Song; mixing: Mixing } {
  const old = mixing.compare!
  const compare = { ...old, ...to }
  const [from, next] = [old[old.side], compare[compare.side]]
  if (from === next) return { song, mixing: { ...mixing, compare } }
  compare.edited = { ...old.edited, [from]: mixNow(song) }
  return { song: applySnapshot(song, snapshotOf(song, compare, next)), mixing: { loaded: next === NOW ? old.loaded : next, compare } }
}

/** Mischungen, an denen während des Vergleichs gedreht wurde und die der Song `kept` nicht enthält */
function loose(song: Song, compare: Compare, kept: Song): { choice: string; song: Song }[] {
  const all = { ...compare.edited, [compare[compare.side]]: mixNow(song) }
  return Object.entries(all).map(([choice, mix]) => ({ choice, song: applySnapshot(song, mix) }))
    .filter((x) => !sameMix(x.song, applySnapshot(song, originOf(song, compare, x.choice))) && !sameMix(x.song, kept))
}

/** Schritte ohne diesen Vergleich: Rückgängig soll einen beendeten nicht wieder öffnen. */
export const without = (steps: Step[], { id }: Compare): Step[] =>
  steps.map((s) => (s.mixing.compare?.id === id ? { ...s, mixing: { ...s.mixing, compare: null } } : s))

/**
 * Beendet den Vergleich. `keep`: Was gerade klingt, bleibt. `back`: der Mix vom Beginn. Woran sonst noch gedreht wurde, steht
 * danach im Verlauf. Steht am Ende wieder der Mix vom Beginn und wurde nur umgeschaltet, verschwindet der Schritt.
 */
export function endCompare(song: Song, past: Step[], mixing: Mixing, how: "keep" | "back"): { song: Song; past: Step[]; mixing: Mixing } {
  const compare = mixing.compare!
  const kept = how === "keep" ? song : applySnapshot(song, compare.before)
  const last = past.at(-1)
  const idle = last?.label === "mix_compare" && last.mixing.compare?.id === compare.id && sameMix(kept, last.song)
  const extra = loose(song, compare, kept).map((x): Step => ({ label: "mix_compare", song: x.song, mixing: { loaded: x.choice || compare.loaded, compare: null } }))
  return {
    song: kept, past: [...without(idle ? past.slice(0, -1) : past, compare), ...extra],
    mixing: { loaded: how === "keep" ? mixing.loaded : compare.loaded, compare: null },
  }
}

/** So steht der Song auf dem Server, solange verglichen wird: mit dem jetzigen Mix. Reines Anhören ändert dort nichts. */
export function savedSong(song: Song, compare: Compare | null): Song {
  if (!compare || compare[compare.side] === NOW) return song
  try { return applySnapshot(song, snapshotOf(song, compare, NOW)) } catch { return song }
}

/** Der Song wird geschlossen, der Verlauf geht mit: Der jetzige Mix bleibt, veränderte Stände kommen als neue Stände dazu. */
export function leaveCompare(song: Song, compare: Compare): Song {
  const kept = savedSong(song, compare)
  return loose(song, compare, kept).filter((x) => x.choice !== NOW).reduce((out, x) => {
    const name = copyName(new Set(out.mixes?.map((m) => m.name)), mixOf(song, x.choice)?.name ?? "")
    try { return { ...out, mixes: saveMix({ ...x.song, mixes: out.mixes }, name).mixes } } catch { return out }          // kein Platz mehr
  }, kept)
}

/** Diese Änderung passt nicht zu den Mischungen, die der Vergleich festhält: Kurven wandern oder eine Spur verschwindet. */
export function breaksCompare(label: string, before: Song, next: Song): boolean {
  const gone = (old: { id: string }[] = [], now: { id: string }[] = []) => old !== now && old.some((x) => !now.some((y) => y.id === x.id))
  return /^(section_(move|double|delete)|rescue)$/.test(label) || gone(before.tracks, next.tracks) || gone(before.groups, next.groups)
}
