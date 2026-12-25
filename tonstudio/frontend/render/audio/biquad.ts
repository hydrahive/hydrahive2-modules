// Filter zweiter Ordnung in allen acht Arten, Formeln der Web-Audio-Norm. Rundung und Grenzfälle wie in Chromium (biquad.cc,
// Copyright (C) 2010 Google Inc., BSD-3-Clause). Der Code ist eigener, die Werte sind in effects.test.ts verglichen.
import { AudioNode, type NodeOptions } from "./node"
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"

export type FilterType = "lowpass" | "highpass" | "bandpass" | "lowshelf" | "highshelf" | "peaking" | "notch" | "allpass"
export interface FilterOptions extends NodeOptions {
  type?: FilterType
  frequency?: number
  detune?: number
  Q?: number
  gain?: number
}
/** b0, b1, b2, a1, a2, durch a0 geteilt */
type Factors = [number, number, number, number, number]

const QUIET = 1e-12 // Darunter ist nichts mehr zu hören, der Filter ruht.
/** Kleinste gewöhnliche Zahl mit 32 Bit. Kleinere setzt Chromium am Blockende auf 0. */
const TINY = 2 ** -126
const fromDb = (db: number) => Math.fround(Math.exp(Math.fround(db * Math.LN10)))
const flat = (level: number): Factors => [level, 0, 0, 0, 0]

/** `f`: Frequenz als Anteil der halben Abtastrate */
export function factors(type: FilterType, f: number, q: number, gain: number): Factors {
  const pass = type === "lowpass" || type === "highpass", a = fromDb(gain / 40)
  if (!(f > 0 && f < 1)) {
    if (pass) return flat((type === "lowpass") === f >= 1 ? 1 : 0)
    if (type === "lowshelf" || type === "highshelf") return flat((type === "lowshelf") === f >= 1 ? a * a : 1)
    return flat(type === "bandpass" ? 0 : 1)
  }
  if (!pass && q <= 0) {
    if (type === "peaking") return flat(a * a)
    if (type === "allpass") return flat(-1)
    if (type === "notch") return flat(0)
    if (type === "bandpass") return flat(1)
  }
  const w = Math.PI * f, k = Math.cos(w), wide = Math.sin(w) / (2 * (pass ? fromDb(q / 20) : q))
  switch (type) {
    case "lowpass": return over(1 + wide, (1 - k) / 2, 1 - k, (1 - k) / 2, -2 * k, 1 - wide)
    case "highpass": return over(1 + wide, (1 + k) / 2, -(1 + k), (1 + k) / 2, -2 * k, 1 - wide)
    case "bandpass": return over(1 + wide, wide, 0, -wide, -2 * k, 1 - wide)
    case "notch": return over(1 + wide, 1, -2 * k, 1, -2 * k, 1 - wide)
    case "allpass": return over(1 + wide, 1 - wide, -2 * k, 1 + wide, -2 * k, 1 - wide)
    case "peaking": return over(1 + wide / a, 1 + wide * a, -2 * k, 1 - wide * a, -2 * k, 1 - wide / a)
  }
  // Kuhschwanz: Der hohe ist der tiefe mit umgedrehtem k.
  const side = type === "lowshelf" ? 1 : -1, c = side * k, k2 = 2 * Math.sqrt(a) * 0.5 * Math.sin(w) * Math.SQRT2, up = a + 1, down = a - 1
  return over(up + down * c + k2, a * (up - down * c + k2), side * 2 * a * (down - up * c), a * (up - down * c - k2), side * -2 * (down + up * c), up + down * c - k2)
}

function over(a0: number, b0: number, b1: number, b2: number, a1: number, a2: number): Factors {
  const share = 1 / a0
  return [b0 * share, b1 * share, b2 * share, a1 * share, a2 * share]
}

export class BiquadFilterNode extends AudioNode {
  readonly frequency: AudioParam
  readonly detune: AudioParam
  readonly Q: AudioParam
  readonly gain: AudioParam
  private kind: FilterType
  /** Je Kanal die letzten zwei Werte davor und dahinter: x1, x2, y1, y2 */
  private states: Float64Array[] = []
  private set: Factors = flat(1)
  /** Werte, zu denen `set` gehört */
  private now = [NaN, NaN, NaN, NaN]

  constructor(context: RenderClock, { type = "lowpass", frequency = 350, detune = 0, Q = 1, gain = 0, ...own }: FilterOptions = {}) {
    super(context, {}, own)
    this.kind = type
    const top = 1200 * Math.log2(3.4028234663852886e38), loudest = 40 * Math.log10(3.4028234663852886e38)
    this.frequency = new AudioParam(context, 350, frequency, { min: 0, max: context.sampleRate / 2 })
    this.detune = new AudioParam(context, 0, detune, { min: -top, max: top })
    this.Q = new AudioParam(context, 1, Q)
    this.gain = new AudioParam(context, 0, gain, { max: loudest })
  }

  get type(): FilterType {
    return this.kind
  }

  /** Beginnt von vorn, wie im Browser. */
  set type(type: FilterType) {
    if (type === this.kind) return
    this.kind = type
    this.states = []
    this.now.fill(NaN)
  }

  protected process(): void {
    const input = this.inputs[0].pull(), { bus } = this.outputs[0], { frequency, Q, gain, detune, states } = this
    const f = frequency.read(), q = Q.read(), g = gain.read(), d = detune.read(), moves = f || q || g || d
    if (input.silent && states.every((s) => s.every((v) => Math.abs(v) < QUIET))) {
      for (const s of states) s.fill(0)
      return bus.quiet(input.data.length)
    }
    while (states.length < input.data.length) states.push(states[0]?.slice() ?? new Float64Array(4))
    // Wird der Eingang mono, klingt die zweite Seite noch aus.
    if (states.length > input.data.length && states[1].every((v, i) => Math.abs(v - states[0][i]) < QUIET)) states.length = input.data.length
    const sides = states.map((_, c) => input.data[Math.min(c, input.data.length - 1)]), out = bus.open(states.length)
    for (let i = 0; i < BLOCK; i++) {
      if (i === 0 || moves) this.tune(f ? f[i] : frequency.level, q ? q[i] : Q.level, g ? g[i] : gain.level, d ? d[i] : detune.level)
      const [b0, b1, b2, a1, a2] = this.set
      for (let c = 0; c < states.length; c++) {
        const s = states[c], x = sides[c][i], y = Math.fround(b0 * x + b1 * s[0] + b2 * s[1] - a1 * s[2] - a2 * s[3])
        s[1] = s[0]; s[0] = x; s[3] = s[2]; s[2] = out[c][i] = y
      }
    }
    for (const s of states) for (let i = 0; i < 4; i++) if (Math.abs(s[i]) < TINY) s[i] = 0
  }

  private tune(f: number, q: number, g: number, d: number): void {
    const { now } = this
    if (now[0] === f && now[1] === q && now[2] === g && now[3] === d) return
    now[0] = f; now[1] = q; now[2] = g; now[3] = d
    this.set = factors(this.kind, (f / (this.context.sampleRate / 2)) * (d ? 2 ** Math.fround(d / 1200) : 1), q, g)
  }
}
