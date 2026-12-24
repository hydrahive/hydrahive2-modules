// Automation: Kurven, die Regler im Lauf des Songs bewegen. Form, erlaubte Regler und Prüfung wie in
// backend/song_model_automation.py. Beide Seiten vergleichen ihre Grenzen mit automationParams.fixture.json.
import { GAIN_MAX, GAIN_MIN } from "../studio/trackEdits"
import type { MasterCurve } from "../types"
import { BANDS, EFFECTS, RANGES, SENDS, type BandName, type EffectName, type SendName } from "./effectModel"
import { LIMITS, MAX_TICK } from "./limits"

type Plain = Exclude<EffectName, "eq">
/** Name eines Reglers: `gain_db`, `sends.reverb`, `effects.filter.freq`, `effects.eq.low.gain_db` */
export type AutomationParam = "gain_db" | "pan" | `sends.${SendName}`
  | { [E in Plain]: `effects.${E}.${Extract<keyof (typeof RANGES)[E], string>}` }[Plain]
  | { [B in BandName]: `effects.eq.${B}.${Extract<keyof (typeof RANGES)[B], string>}` }[BandName]

export interface AutomationPoint {
  tick: number
  value: number
  /** Der Wert bleibt bis zum nächsten Punkt stehen, sonst läuft er gerade dorthin, bei Frequenzen, Zeiten und Verhältnissen logarithmisch wie der Regler. */
  hold?: true
}
/** Vor dem ersten Punkt gilt der erste Wert, nach dem letzten der letzte. */
export interface AutomationCurve {
  param: AutomationParam
  /** Aus: Es gilt der Regler. */
  on: boolean
  /** Aufsteigend, je Tick einer, mindestens einer */
  points: AutomationPoint[]
}

type Limits = readonly [min: number, max: number]
const numbers = (part: keyof typeof RANGES, prefix: string): [string, Limits][] =>
  Object.entries<readonly [number, number, number]>(RANGES[part]).map(([field, [min, max]]) => [`${prefix}.${field}`, [min, max]])
/** Alle Regler mit ihren Grenzen, abgeleitet aus denen der Regler selbst */
export const AUTOMATION = Object.fromEntries([
  ["gain_db", [GAIN_MIN, GAIN_MAX]], ["pan", [-1, 1]], ...SENDS.map((name) => [`sends.${name}`, [0, 1]]),
  ...EFFECTS.flatMap((name) => (name === "eq" ? BANDS.flatMap((band) => numbers(band, `effects.eq.${band}`)) : numbers(name, `effects.${name}`))),
]) as Record<AutomationParam, Limits>
export const isParam = (name: unknown): name is AutomationParam => typeof name === "string" && Object.hasOwn(AUTOMATION, name)

// Prüfung eines Songs aus dem Browser, siehe studio/songCheck.ts
type Bag = Record<string, unknown>
const bag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v)
function isCurve(v: unknown): v is AutomationCurve {
  if (!bag(v) || !isParam(v.param) || typeof v.on !== "boolean" || !Array.isArray(v.points)) return false
  if (v.points.length === 0 || v.points.length > LIMITS.curve) return false
  const [min, max] = AUTOMATION[v.param]
  let before = -1
  return v.points.every((p: unknown) => {
    if (!bag(p) || !Number.isInteger(p.tick) || (p.tick as number) <= before || (p.tick as number) > MAX_TICK) return false
    before = p.tick as number
    return typeof p.value === "number" && p.value >= min && p.value <= max && (p.hold === undefined || p.hold === true)
  })
}
export const isCurves = (v: unknown): v is AutomationCurve[] =>
  Array.isArray(v) && v.every(isCurve) && new Set(v.map((c) => c.param)).size === v.length
export const isMasterCurves = (v: unknown): v is MasterCurve[] => isCurves(v) && v.every((c) => c.param === "gain_db")

/**
 * Bis Paket J war `automation` eine freie Liste ohne Wirkung. Einträge, denen `param`, `on` oder `points` fehlt, stammen von
 * dort und fallen weg, wie beim Laden vom Server. Ohne solche kommt derselbe Song zurück.
 */
export function withoutForeign(song: unknown): unknown {
  if (!bag(song) || !Array.isArray(song.tracks)) return song
  const known = (c: unknown) => !bag(c) || ["param", "on", "points"].every((field) => Object.hasOwn(c, field))
  const tracks = song.tracks.map((t: unknown) => (bag(t) && Array.isArray(t.automation) && !t.automation.every(known) ? { ...t, automation: t.automation.filter(known) } : t))
  return tracks.every((t, i) => t === (song.tracks as unknown[])[i]) ? song : { ...song, tracks }
}
