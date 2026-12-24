// Effekte einstellen, als reine Funktionen für `useStudio.change`. Ändert sich nichts, kommt derselbe Song zurück. Zahlen
// außerhalb der Grenzen gelten als die nächste erlaubte, unbrauchbare Angaben zählen nicht. Was danach in Grundstellung
// steht, fehlt im Song, so schreibt es auch der Server.
import type { Song } from "../types"
import {
  BANDS, DEFAULTS, ECHO_NOTES, effectOf, EFFECTS, FILTER_TYPES, RANGES, RETURN_DEFAULTS, returnOf, SENDS,
  type AllEffects, type AllReturns, type BandName, type EffectName, type Effects, type Returns, type SendName,
} from "./effectModel"
import { CHAINS, PRESETS, type ChainId, type PresetId } from "./effectPresets"

/** Kanalzug, um den es geht */
export interface Channel {
  kind: "track" | "group"
  id: string
}
type Mixed = { id: string; effects?: Effects; sends?: Record<string, number> }

const same = (a: unknown, b: unknown): boolean => {
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>]
  return Object.keys({ ...x, ...y }).every((k) => same(x[k], y[k]))
}
export const channelOf = (song: Song, { kind, id }: Channel): Mixed | undefined => (kind === "track" ? song.tracks : song.groups ?? []).find((x) => x.id === id)

function edit(song: Song, channel: Channel, change: (old: Mixed) => Mixed): Song {
  const old = channelOf(song, channel)
  const next = old && change(old)
  if (!old || next === old) return song
  return channel.kind === "track" ? { ...song, tracks: song.tracks.map((t) => (t === old ? next as typeof t : t)) } : { ...song, groups: song.groups!.map((g) => (g === old ? next as typeof g : g)) }
}

/** Nur brauchbare Angaben, begrenzt und auf Tausendstel gerundet */
function allowed(part: keyof typeof RANGES, patch: object): object {
  const ranges: Record<string, readonly [number, number, number]> = RANGES[part]
  return Object.fromEntries(Object.entries(patch).flatMap(([field, value]): [string, unknown][] => {
    const range = Object.hasOwn(ranges, field) ? ranges[field] : undefined
    if (range) return Number.isFinite(value) ? [[field, Math.round(Math.min(range[1], Math.max(range[0], value)) * 1000) / 1000 || 0]] : []
    if (field === "on" || field === "ping_pong") return typeof value === "boolean" ? [[field, value]] : []
    const names: readonly string[] = field === "type" && part === "filter" ? FILTER_TYPES : field === "note" && part === "echo" ? Object.keys(ECHO_NOTES) : []
    return names.includes(value as string) ? [[field, value]] : []
  }))
}

/** Dieselben Einträge mit einem neuen. In Grundstellung fällt er weg. */
function put<T extends object, K extends keyof T>(all: T | undefined, order: readonly K[], name: K, next: T[K], start: T[K]): T | undefined {
  const entries = order.flatMap((k): [K, unknown][] => (k === name ? (same(next, start) ? [] : [[k, next]]) : all?.[k] === undefined ? [] : [[k, all[k]]]))
  return entries.length > 0 ? Object.fromEntries(entries) as T : undefined
}
function withEffects(channel: Mixed, effects: Effects | undefined): Mixed {
  if (same(channel.effects ?? {}, effects ?? {})) return channel
  const { effects: _, ...rest } = channel
  return effects ? { ...rest, effects } : rest
}

export type EffectPatch<E extends EffectName> = E extends "eq" ? { on?: boolean } & { [B in BandName]?: Partial<AllEffects["eq"][B]> } : Partial<AllEffects[E]>

/** Stellt Werte ein. Der Schalter bleibt, wie er ist, außer `on` steht dabei. Beim EQ je Band nur, was sich ändert. */
export function setEffect<E extends EffectName>(song: Song, channel: Channel, name: E, patch: EffectPatch<E>): Song {
  return edit(song, channel, (old) => {
    const now = effectOf(old.effects, name)
    let next = { ...now, ...allowed(name === "eq" ? "low" : name as Exclude<EffectName, "eq">, name === "eq" ? { on: patch.on } : patch) }
    if (name === "eq") for (const band of BANDS) next = { ...next, [band]: { ...(now as AllEffects["eq"])[band], ...allowed(band, (patch as EffectPatch<"eq">)[band] ?? {}) } }
    return withEffects(old, put<AllEffects, E>(old.effects as AllEffects | undefined, EFFECTS as readonly string[] as E[], name, next, DEFAULTS[name]))
  })
}
/** Ein oder aus. Die Werte bleiben gemerkt. */
export const switchEffect = (song: Song, channel: Channel, name: EffectName, on: boolean): Song => setEffect(song, channel, name, { on } as EffectPatch<typeof name>)
/** Zurück auf die Grundwerte, damit auch aus */
export const resetEffect = (song: Song, channel: Channel, name: EffectName): Song => edit(song, channel, (old) => {
  const { [name]: _, ...left } = old.effects ?? {}
  return withEffects(old, Object.keys(left).length > 0 ? left : undefined)
})

/** Anteil für Hall oder Echo, 0 bis 1 */
export function setSend(song: Song, channel: Channel, name: SendName, share: number): Song {
  if (!Number.isFinite(share)) return song
  const next = Math.round(Math.min(1, Math.max(0, share)) * 1000) / 1000
  return edit(song, channel, (old) => {
    if ((old.sends?.[name] ?? 0) === next) return old
    const { [name]: _, ...left } = old.sends ?? {}
    const sends = next > 0 ? { ...left, [name]: next } : left
    if (channel.kind === "track" || Object.keys(sends).length > 0) return { ...old, sends }          // an der Spur steht es immer
    const { sends: _gone, ...rest } = old
    return rest
  })
}

/** Stellt Hall oder Echo des Songs ein, `gain_db` ist der Pegel des Rückwegs. */
export function setReturn<S extends SendName>(song: Song, name: S, patch: Partial<AllReturns[S]>): Song {
  const next = { ...returnOf(song.returns, name), ...allowed(name, patch) }
  return withReturns(song, put<AllReturns, S>(song.returns as AllReturns | undefined, SENDS as readonly string[] as S[], name, next, RETURN_DEFAULTS[name]))
}
export const resetReturn = (song: Song, name: SendName): Song => setReturn(song, name, RETURN_DEFAULTS[name])
function withReturns(song: Song, returns: Returns | undefined): Song {
  if (same(song.returns ?? {}, returns ?? {})) return song
  const { returns: _, ...rest } = song
  return returns ? { ...rest, returns } : rest
}

const presetOf = <T>(name: keyof typeof PRESETS, preset: string): T | undefined =>
  (Object.hasOwn(PRESETS[name], preset) ? (PRESETS[name] as Record<string, unknown>)[preset] as T : undefined)

/** Voreinstellung eines Effekts. Sie ersetzt alle seine Werte und schaltet ihn ein. */
export function applyPreset<E extends EffectName>(song: Song, channel: Channel, name: E, preset: PresetId<E>): Song {
  const values = presetOf<EffectPatch<E>>(name, preset)
  return values ? setEffect(resetEffect(song, channel, name), channel, name, { ...values, on: true }) : song
}
/** Voreinstellung für Hall oder Echo des Songs. Der Pegel des Rückwegs bleibt. */
export function applyReturnPreset<S extends SendName>(song: Song, name: S, preset: PresetId<S>): Song {
  const values = presetOf<Partial<AllReturns[S]>>(name, preset)
  return values ? setReturn(song, name, { ...RETURN_DEFAULTS[name], ...values, gain_db: returnOf(song.returns, name).gain_db }) : song
}
/** Fertige Kette: ersetzt alle Effekte und beide Anteile des Kanalzugs. Hall und Echo des Songs bleiben, wie sie sind. */
export function applyChain(song: Song, channel: Channel, chain: ChainId): Song {
  if (!Object.hasOwn(CHAINS, chain) || !channelOf(song, channel)) return song
  const { effects, sends }: { effects: { [E in EffectName]?: string }; sends: { [S in SendName]?: number } } = CHAINS[chain]
  let next = song
  for (const name of EFFECTS) next = effects[name] === undefined ? resetEffect(next, channel, name) : applyPreset(next, channel, name, effects[name] as PresetId<typeof name>)
  for (const name of SENDS) next = setSend(next, channel, name, sends[name] ?? 0)
  return same(channelOf(next, channel), channelOf(song, channel)) ? song : next
}
