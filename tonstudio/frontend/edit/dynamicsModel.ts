// Seitenkette je Spur und Gruppe, Limiter der Summe: Form, Grenzen und Grundwerte. Dieselben Zahlen stehen in
// backend/song_model_dynamics.py, tests/test_dynamics.py vergleicht beide.

type Range = readonly [min: number, max: number, start: number]
/** Kleinster, größter und Grundwert */
export const DYNAMICS = {
  sidechain: { amount_db: [0, 48, 12], attack_ms: [1, 100, 5], release_ms: [10, 2000, 200] },
  limiter: { ceiling_db: [-24, 0, -1], release_ms: [10, 1000, 100] },
} as const satisfies Record<string, Record<string, Range>>

/** Die Spur weicht aus, wenn eine andere spielt. */
export interface Sidechain {
  on: boolean
  /** ID der auslösenden Spur. `null` oder nicht mehr im Song: Die Seitenkette ruht. */
  source: string | null
  /** Nur diese Tonhöhe im Pattern löst aus, etwa die Bassdrum. `null`: jede Note. Bei Audiospuren ohne Bedeutung. */
  pitch: number | null
  /** So viel leiser wird die Spur */
  amount_db: number
  attack_ms: number
  release_ms: number
}
export interface Limiter {
  on: boolean
  /** Obergrenze der Ausgabe in dB */
  ceiling_db: number
  release_ms: number
}
export const SIDECHAIN: Sidechain = { on: false, source: null, pitch: null, amount_db: 12, attack_ms: 5, release_ms: 200 }
export const LIMITER: Limiter = { on: false, ceiling_db: -1, release_ms: 100 }

// Prüfung eines Songs aus dem Browser, siehe studio/songCheck.ts
type Bag = Record<string, unknown>
const bag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v)
const numbers = (v: Bag, part: keyof typeof DYNAMICS) => Object.entries<Range>(DYNAMICS[part]).every(([field, [min, max]]) => {
  const x = v[field]
  return typeof x === "number" && x >= min && x <= max
})
const isPitch = (v: unknown) => v === null || (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 127)
const isSource = (v: unknown) => v === null || (typeof v === "string" && v.length >= 1 && v.length <= 64)
export const isSidechain = (v: unknown): boolean => v === undefined
  || (bag(v) && typeof v.on === "boolean" && isSource(v.source) && isPitch(v.pitch) && numbers(v, "sidechain"))
export const isLimiter = (v: unknown): boolean => v === undefined || (bag(v) && typeof v.on === "boolean" && numbers(v, "limiter"))
