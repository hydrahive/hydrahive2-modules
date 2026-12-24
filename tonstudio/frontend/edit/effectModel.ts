// Effekte je Spur und Gruppe, dazu Hall und Echo des Songs: Form, Grenzen und Grundwerte. Dieselben Zahlen stehen in
// backend/song_model_fx.py, tests/test_effects.py vergleicht beide.

type Range = readonly [min: number, max: number, start: number]
/** Zahlen eines Effekts: kleinster, größter und Grundwert */
export const RANGES = {
  filter: { freq: [20, 20000, 1000], q: [0.1, 18, 0.71] },
  low: { freq: [20, 20000, 100], gain_db: [-18, 18, 0] },
  low_mid: { freq: [20, 20000, 400], gain_db: [-18, 18, 0], q: [0.1, 18, 1] },
  high_mid: { freq: [20, 20000, 2500], gain_db: [-18, 18, 0], q: [0.1, 18, 1] },
  high: { freq: [20, 20000, 8000], gain_db: [-18, 18, 0] },
  compressor: { threshold_db: [-60, 0, -24], ratio: [1, 20, 4], attack_ms: [0, 500, 10], release_ms: [10, 1000, 150], gain_db: [0, 24, 0] },
  distortion: { drive_db: [0, 40, 12], tone_hz: [500, 20000, 8000], mix: [0, 1, 1], gain_db: [-24, 12, 0] },
  chorus: { rate_hz: [0.05, 8, 0.8], depth_ms: [0, 8, 3], mix: [0, 1, 0.5] },
  reverb: { length_s: [0.1, 10, 2], predelay_ms: [0, 250, 20], damping_hz: [500, 20000, 6000], gain_db: [-60, 24, 0] },
  echo: { feedback: [0, 0.95, 0.35], damping_hz: [500, 20000, 4000], gain_db: [-60, 24, 0] },
} as const satisfies Record<string, Record<string, Range>>

type Part = keyof typeof RANGES
type Numbers<K extends Part> = { -readonly [F in keyof (typeof RANGES)[K]]: number }

/** In dieser Reihenfolge geht der Klang hindurch. */
export const EFFECTS = ["filter", "eq", "compressor", "distortion", "chorus"] as const
export type EffectName = (typeof EFFECTS)[number]
export const BANDS = ["low", "low_mid", "high_mid", "high"] as const
export type BandName = (typeof BANDS)[number]
export const FILTER_TYPES = ["lowpass", "highpass", "bandpass"] as const
/** Notenwerte des Echos in Viertelnoten. „d“ ist punktiert, „t“ triolisch. */
export const ECHO_NOTES = {
  "1/1": 4, "1/2": 2, "1/2d": 3, "1/2t": 4 / 3, "1/4": 1, "1/4d": 1.5, "1/4t": 2 / 3, "1/8": 0.5, "1/8d": 0.75, "1/8t": 1 / 3, "1/16": 0.25, "1/16d": 0.375, "1/16t": 1 / 6,
} as const
export type EchoNote = keyof typeof ECHO_NOTES
export const SENDS = ["reverb", "echo"] as const
export type SendName = (typeof SENDS)[number]

export interface AllEffects {
  filter: Numbers<"filter"> & { on: boolean; type: (typeof FILTER_TYPES)[number] }
  eq: { on: boolean } & { [B in BandName]: Numbers<B> }
  compressor: Numbers<"compressor"> & { on: boolean }
  distortion: Numbers<"distortion"> & { on: boolean }
  chorus: Numbers<"chorus"> & { on: boolean }
}
/** Fehlt ein Effekt, ist er aus und steht auf seinen Grundwerten. */
export type Effects = Partial<AllEffects>
export interface AllReturns {
  reverb: Numbers<"reverb">
  echo: Numbers<"echo"> & { note: EchoNote; ping_pong: boolean }
}
export type Returns = Partial<AllReturns>

const start = <K extends Part>(part: K): Numbers<K> =>
  Object.fromEntries(Object.entries<Range>(RANGES[part]).map(([field, range]) => [field, range[2]])) as Numbers<K>
export const DEFAULTS: AllEffects = {
  filter: { on: false, type: "lowpass", ...start("filter") },
  eq: { on: false, low: start("low"), low_mid: start("low_mid"), high_mid: start("high_mid"), high: start("high") },
  compressor: { on: false, ...start("compressor") },
  distortion: { on: false, ...start("distortion") },
  chorus: { on: false, ...start("chorus") },
}
export const RETURN_DEFAULTS: AllReturns = { reverb: start("reverb"), echo: { note: "1/8", ping_pong: false, ...start("echo") } }

export const effectOf = <E extends EffectName>(effects: Effects | undefined, name: E): AllEffects[E] => effects?.[name] ?? DEFAULTS[name]
export const returnOf = <S extends SendName>(returns: Returns | undefined, name: S): AllReturns[S] => returns?.[name] ?? RETURN_DEFAULTS[name]

// Prüfung eines Songs aus dem Browser, siehe studio/songCheck.ts. Fehlende Werte ergänzt nur der Server.
type Bag = Record<string, unknown>
const bag = (v: unknown): v is Bag => typeof v === "object" && v !== null && !Array.isArray(v)
const numbers = (v: unknown, part: Part): v is Bag => bag(v) && Object.entries<Range>(RANGES[part]).every(([field, [min, max]]) => {
  const x = v[field]
  return typeof x === "number" && x >= min && x <= max
})
const known = (list: readonly string[], v: unknown) => typeof v === "string" && list.includes(v)
const optional = (v: unknown, check: (v: unknown) => boolean) => v === undefined || check(v)
const effect = (name: EffectName) => (v: unknown): boolean => bag(v) && typeof v.on === "boolean"
  && (name === "eq" ? BANDS.every((band) => numbers(v[band], band)) : numbers(v, name) && (name !== "filter" || known(FILTER_TYPES, v.type)))

export const isEffects = (v: unknown): boolean => optional(v, (x) => bag(x) && EFFECTS.every((name) => optional(x[name], effect(name))))
export const isShares = (v: unknown): boolean => bag(v) && SENDS.every((name) => optional(v[name], (x) => typeof x === "number" && x >= 0 && x <= 1))
export const isReturns = (v: unknown): boolean => optional(v, (x) => bag(x) && optional(x.reverb, (r) => numbers(r, "reverb"))
  && optional(x.echo, (e) => numbers(e, "echo") && known(Object.keys(ECHO_NOTES), e.note) && typeof e.ping_pong === "boolean"))
