// Mix-Stände: was das Mischpult einstellt, je Spur und Gruppe unter ihrer ID, dazu Summe, Hall und Echo. Form und Prüfung wie in
// backend/song_model_mix.py, tests/test_mixes.py vergleicht beide.
import type { Song, TrackGroup } from "../types"
import { isCurves, isMasterCurves } from "./automationModel"
import { isLimiter, isSidechain } from "./dynamicsModel"
import { isEffects, isReturns, isShares, type Returns } from "./effectModel"

/** Felder eines Kanalzugs, die zum Mix gehören. Fehlt hier eins, schlagen mixes.test.ts und tests/test_mixes.py an. */
export const MIX_FIELDS = ["mute", "solo", "gain_db", "pan", "effects", "sends", "sidechain", "automation"] as const
export type MixField = (typeof MIX_FIELDS)[number]
/** Was in Grundstellung steht, fehlt. `{}` heißt also: alles auf Grundstellung. */
export type ChannelMix = Partial<Pick<TrackGroup, MixField>>

/** Ein Mix ohne Namen, siehe `mixNow` */
export interface MixSnapshot {
  /** Spur-ID → Einstellungen. Darf Spuren nennen, die es nicht mehr gibt. */
  tracks: Record<string, ChannelMix>
  groups: Record<string, ChannelMix>
  master: Song["master"]
  /** Hall und Echo des Songs. Fehlt in Grundstellung. */
  returns?: Returns
}
export interface Mix extends MixSnapshot {
  id: string
  name: string
  /** Zeitpunkt in UTC, „2026-12-24T08:00:00Z“ */
  created_at: string
}

// Prüfung eines Songs aus dem Browser, siehe studio/songCheck.ts
type Bag = Record<string, unknown>
const bag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v)
const num = (v: unknown, min: number, max: number) => typeof v === "number" && v >= min && v <= max
const optional = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v)
const flag = (v: unknown) => typeof v === "boolean"
const isId = (v: unknown) => typeof v === "string" && v.length >= 1 && v.length <= 64
const CREATED_AT = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,6})?Z$/

/** Die Mischpult-Felder einer Gruppe oder eines Eintrags im Stand */
export const isChannelMix = (v: unknown): v is ChannelMix => bag(v) && optional(v.mute, flag) && optional(v.solo, flag)
  && optional(v.gain_db, (x) => num(x, -60, 24)) && optional(v.pan, (x) => num(x, -1, 1)) && isEffects(v.effects)
  && optional(v.sends, isShares) && isSidechain(v.sidechain) && optional(v.automation, isCurves)
export const isMaster = (v: unknown): v is Song["master"] => bag(v) && num(v.gain_db, -60, 24) && num(v.loudness_lufs, -40, 0)
  && isLimiter(v.limiter) && optional(v.automation, isMasterCurves)
const channels = (v: unknown) => bag(v) && Object.entries(v).every(([id, x]) => isId(id) && isChannelMix(x))
const isMix = (v: unknown): v is Mix => bag(v) && isId(v.id) && typeof v.name === "string" && [...v.name].length <= 120
  && typeof v.created_at === "string" && CREATED_AT.test(v.created_at)
  && channels(v.tracks) && channels(v.groups) && isMaster(v.master) && isReturns(v.returns)
export const isMixes = (v: unknown): boolean => optional(v, (x) => (
  Array.isArray(x) && x.every(isMix) && new Set(x.map((m) => m.id)).size === x.length))
