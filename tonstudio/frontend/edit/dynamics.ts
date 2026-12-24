// Seitenkette und Limiter einstellen, als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song
// zurück. Zahlen außerhalb der Grenzen gelten als die nächste erlaubte, unbrauchbare Angaben zählen nicht. Was danach in
// Grundstellung steht, fehlt im Song, so schreibt es auch der Server.
import type { Song, Track, TrackGroup } from "../types"
import { DYNAMICS, LIMITER, SIDECHAIN, type Limiter, type Sidechain } from "./dynamicsModel"
import type { Channel } from "./effects"
import { mapMixes } from "./mixUpkeep"

type Ducked = { sidechain?: Sidechain }
const find = (song: Song, { kind, id }: Channel): (Ducked & { id: string }) | undefined => (kind === "track" ? song.tracks : song.groups ?? []).find((x) => x.id === id)
export const sidechainOf = (song: Song, channel: Channel): Sidechain => find(song, channel)?.sidechain ?? SIDECHAIN
export const limiterOf = (song: Song): Limiter => song.master.limiter ?? LIMITER

const same = <T extends object>(a: T, b: T) => (Object.keys(a) as (keyof T)[]).every((k) => a[k] === b[k])
/** Nur brauchbare Zahlen, begrenzt und auf Tausendstel gerundet */
function numbers(part: keyof typeof DYNAMICS, patch: object): object {
  const ranges: Record<string, readonly [number, number, number]> = DYNAMICS[part]
  return Object.fromEntries(Object.entries(patch).flatMap(([field, value]) => (
    Object.hasOwn(ranges, field) && Number.isFinite(value) ? [[field, Math.round(Math.min(ranges[field][1], Math.max(ranges[field][0], value)) * 1000) / 1000 || 0]] : [])))
}

/** Dieselbe Spur oder Gruppe mit anderer Seitenkette, in Grundstellung ohne das Feld */
function withSidechain<T extends Ducked>(item: T, next: Sidechain): T {
  const { sidechain: _, ...rest } = item
  return (same(next, SIDECHAIN) ? rest : { ...rest, sidechain: next }) as T
}

/**
 * Stellt Werte ein, der Schalter bleibt, wie er ist, außer `on` steht dabei. Auslöser kann jede andere Spur im Song sein,
 * `null` nimmt ihn weg. Mit einem anderen Auslöser gilt wieder jede Note, außer `pitch` steht dabei.
 */
export function setSidechain(song: Song, channel: Channel, patch: Partial<Sidechain>): Song {
  const item = find(song, channel)
  if (!item) return song
  const now = item.sidechain ?? SIDECHAIN
  const next = { ...now, ...numbers("sidechain", patch) }
  if (typeof patch.on === "boolean") next.on = patch.on
  const { source, pitch } = patch
  if (source === null || (source !== undefined && song.tracks.some((t) => t.id === source) && !(channel.kind === "track" && channel.id === source))) {
    if (source !== now.source) next.pitch = null
    next.source = source
  }
  if (pitch === null || (Number.isInteger(pitch) && pitch! >= 0 && pitch! <= 127)) next.pitch = pitch!
  if (same(next, now)) return song
  const edited = <T extends Ducked>(all: readonly T[]) => all.map((x) => ((x as Ducked) === item ? withSidechain(x, next) : x))
  return channel.kind === "track" ? { ...song, tracks: edited<Track>(song.tracks) } : { ...song, groups: edited<TrackGroup>(song.groups!) }
}
export const switchSidechain = (song: Song, channel: Channel, on: boolean): Song => setSidechain(song, channel, { on })
/** Zurück auf die Grundwerte, damit auch aus und ohne Auslöser */
export const resetSidechain = (song: Song, channel: Channel): Song => setSidechain(song, channel, SIDECHAIN)

/** Voreinstellungen der Seitenkette. Die Namen stehen in texts.ts: `sidechain_preset_<ID>`. */
export const SIDECHAIN_PRESETS = {
  subtle: { amount_db: 4, attack_ms: 10, release_ms: 150 },
  bass: { amount_db: 12, attack_ms: 3, release_ms: 120 },
  pump: { amount_db: 24, attack_ms: 2, release_ms: 350 },
} as const satisfies Record<string, Partial<Sidechain>>
export type SidechainPreset = keyof typeof SIDECHAIN_PRESETS
/** Setzt Stärke, Ansprechen und Loslassen und schaltet ein. Auslöser und Tonhöhe bleiben. */
export const applySidechainPreset = (song: Song, channel: Channel, preset: SidechainPreset): Song =>
  Object.hasOwn(SIDECHAIN_PRESETS, preset) ? setSidechain(song, channel, { ...SIDECHAIN_PRESETS[preset], on: true }) : song

export function setLimiter(song: Song, patch: Partial<Limiter>): Song {
  const now = limiterOf(song)
  const next = { ...now, ...numbers("limiter", patch), ...(typeof patch.on === "boolean" && { on: patch.on }) }
  if (same(next, now)) return song
  const { limiter: _, ...master } = song.master
  return { ...song, master: same(next, LIMITER) ? master : { ...master, limiter: next } }
}
export const switchLimiter = (song: Song, on: boolean): Song => setLimiter(song, { on })
export const resetLimiter = (song: Song): Song => setLimiter(song, LIMITER)

/** Auslöser, die in `ids` stehen, zeigen danach auf die neue Spur. Für Kopien, bei denen beide mitkommen. */
export function moveSource<T extends Ducked>(item: T, ids: ReadonlyMap<string, string>): T {
  const next = item.sidechain?.source == null ? undefined : ids.get(item.sidechain.source)
  return next === undefined ? item : { ...item, sidechain: { ...item.sidechain!, source: next } }
}
/** Vergisst Auslöser, die es nicht mehr gibt, auch in den Mix-Ständen. Sonst übernähme eine spätere Spur mit derselben ID ihre Rolle. */
export function dropSources(song: Song): Song {
  const ids = new Set(song.tracks.map((t) => t.id))
  const lost = ({ sidechain }: Ducked) => sidechain?.source != null && !ids.has(sidechain.source)
  const clean = <T extends Ducked>(x: T): T => (lost(x) ? withSidechain(x, { ...x.sidechain!, source: null, pitch: null }) : x)
  const next = mapMixes(song, clean)
  if (!song.tracks.some(lost) && !song.groups?.some(lost)) return next
  return { ...next, tracks: song.tracks.map(clean), ...(song.groups && { groups: song.groups.map(clean) }) }
}
