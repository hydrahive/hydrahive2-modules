// Mix-Stände speichern und einstellen, als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song
// zurück, unveränderte Teile behalten ihre Objekte. Beim Umbau des Songs hält mixUpkeep.ts die Stände passend.
import type { Song, Track, TrackGroup } from "../types"
import { withinLimits, withinLooseLimit } from "./limits"
import { type ChannelMix, MIX_FIELDS, type Mix, type MixSnapshot } from "./mixModel"
import { freshIds } from "./parts"
import { shortName } from "./tracks"

/** `next`, aber mit den Objekten aus `old`, wo beide gleich sind. Ist alles gleich, kommt `old` zurück. */
function share<T>(old: T, next: T): T {
  if (old === next || typeof old !== "object" || typeof next !== "object" || old === null || next === null) return next
  if (Array.isArray(old) !== Array.isArray(next)) return next
  if (Array.isArray(old) && Array.isArray(next)) {
    const items = next.map((x, i) => (i < old.length ? share(old[i], x) : x))
    return items.length === old.length && items.every((x, i) => x === old[i]) ? old : (items as T)
  }
  const before = old as Record<string, unknown>
  const items = Object.entries(next).filter(([, x]) => x !== undefined).map(([k, x]): [string, unknown] => [k, Object.hasOwn(before, k) ? share(before[k], x) : x])
  const count = Object.values(before).filter((x) => x !== undefined).length
  return items.length === count && items.every(([k, x]) => before[k] === x) ? old : (Object.fromEntries(items) as T)
}

/** 0, aus, leer oder gar nicht da */
const isStart = (v: unknown) => !v || (typeof v === "object" && Object.keys(v).length === 0)
const channelMix = (item: ChannelMix): ChannelMix =>
  Object.fromEntries(MIX_FIELDS.filter((field) => !isStart(item[field])).map((field) => [field, item[field]]))
const byId = (items: readonly (Track | TrackGroup)[] = []) => Object.fromEntries(items.map((x) => [x.id, channelMix(x)]))

/** Der jetzige Mix als loser Stand, ohne ihn im Song abzulegen. `applySnapshot` stellt ihn wieder ein. */
export const mixNow = (song: Song): MixSnapshot => ({
  tracks: byId(song.tracks), groups: byId(song.groups), master: song.master, ...(!isStart(song.returns) && { returns: song.returns }),
})

/** Diese Felder stehen auch in Grundstellung da, die übrigen fehlen dann. */
const TRACK_START = { mute: false, solo: false, gain_db: 0, pan: 0, sends: {}, automation: [] } satisfies ChannelMix
const GROUP_START = { mute: false, solo: false } satisfies ChannelMix

function setChannels<T extends Track | TrackGroup>(items: T[], mixes: MixSnapshot["tracks"], start: ChannelMix): T[] {
  return share(items, items.map((item) => {
    if (!Object.hasOwn(mixes, item.id)) return item
    const [now, wanted] = [channelMix(item), channelMix(mixes[item.id])]
    if (share(now, wanted) === now) return item
    const rest = Object.fromEntries(Object.entries(item).filter(([field]) => !(MIX_FIELDS as readonly string[]).includes(field)))
    return { ...rest, ...start, ...share(now, wanted) } as T
  }))
}

/**
 * Stellt einen losen Stand ein. Spuren und Gruppen, die er nicht kennt, bleiben, wie sie sind. Was er kennt und der Song
 * nicht mehr hat, zählt nicht. Eine Seitenkette, deren Auslöser fehlt, kommt mit und ruht.
 */
export function applySnapshot(song: Song, mix: MixSnapshot): Song {
  const tracks = setChannels(song.tracks, mix.tracks, TRACK_START)
  const groups = song.groups && setChannels(song.groups, mix.groups, GROUP_START)
  const master = share(song.master, mix.master)
  const returns = isStart(mix.returns) ? undefined : share(song.returns, mix.returns)
  const sameReturns = returns === song.returns || (!returns && isStart(song.returns))
  if (tracks === song.tracks && groups === song.groups && master === song.master && sameReturns) return song
  const { returns: _, ...rest } = song
  return withinLooseLimit(withinLimits({ ...rest, tracks, ...(groups && { groups }), master, ...(returns && { returns }) }))
}

const find = (song: Song, id: string) => song.mixes?.find((m) => m.id === id)
const withMix = (song: Song, old: Mix, next: Mix): Song =>
  next === old ? song : { ...song, mixes: song.mixes!.map((m) => (m === old ? next : m)) }

/** Legt den jetzigen Mix als neuen Stand ans Ende der Liste. `createdAt`: Zeitpunkt in UTC, ISO 8601 */
export function saveMix(song: Song, name: string, createdAt: string = new Date().toISOString()): Song {
  const id = freshIds("m", (song.mixes ?? []).map((m) => m.id))()
  const mix: Mix = { id, name: shortName(name), created_at: createdAt, ...mixNow(song) }
  return withinLooseLimit(withinLimits({ ...song, mixes: [...(song.mixes ?? []), mix] }))
}

/** Der Stand hält danach den jetzigen Mix fest. ID, Name, Platz und Zeitpunkt des Anlegens bleiben. */
export function overwriteMix(song: Song, id: string): Song {
  const old = find(song, id)
  if (!old) return song
  const next = withMix(song, old, share(old, { id, name: old.name, created_at: old.created_at, ...mixNow(song) }))
  return next === song ? song : withinLooseLimit(withinLimits(next))
}

export function renameMix(song: Song, id: string, name: string): Song {
  const old = find(song, id)
  return old && old.name !== shortName(name) ? withMix(song, old, { ...old, name: shortName(name) }) : song
}

/** Mit dem letzten Stand verschwindet auch das Feld. */
export function deleteMix(song: Song, id: string): Song {
  if (!find(song, id)) return song
  const { mixes, ...rest } = song
  return mixes!.length === 1 ? rest : { ...rest, mixes: mixes!.filter((m) => m.id !== id) }
}

/** Stellt einen Stand ein, siehe `applySnapshot`. */
export function applyMix(song: Song, id: string): Song {
  const mix = find(song, id)
  return mix ? applySnapshot(song, mix) : song
}

/** Der erste Stand, der gerade genau eingestellt ist: Ihn einzustellen änderte nichts. Spuren, die er nicht kennt, zählen nicht. */
export const matchingMix = (song: Song): Mix | undefined => song.mixes?.find((mix) => isSet(song, mix))
function isSet(song: Song, mix: MixSnapshot): boolean {
  return share(song.master, mix.master) === song.master && setChannels(song.tracks, mix.tracks, TRACK_START) === song.tracks
    && (!song.groups || setChannels(song.groups, mix.groups, GROUP_START) === song.groups)
    && (isStart(mix.returns) ? isStart(song.returns) : share(song.returns, mix.returns) === song.returns)
}
