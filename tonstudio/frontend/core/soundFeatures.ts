// Was ein Klang je Zeitschritt spielt: welche der zwölf Tonklassen klingen und wie viel neu anschlägt. Grundlage für den
// Vergleich von Vorlage und Fassung (similarity.ts). Reine Funktionen.
import { createFft } from "./fft"

const SIZE = 4096
const HOP = 512
/** Mehr Höhen braucht der Vergleich nicht, halbe Rate heißt halbe Arbeit. */
const RATE = 24_000
/** Grundtöne und ihre ersten Obertöne. Darüber überwiegen Becken und Zischlaute. */
const [LOW_HZ, HIGH_HZ] = [60, 2000]
/** So viel leiser als die lauteste Stelle gilt als Stille (−60 dB) */
const QUIET = 1e-3
/** Auf diese mittlere Stärke kommt jeder Klang, bevor die Anschläge zählen: Leise und laute Fassungen zählen gleich. */
const LEVEL = 0.15

export interface SoundFeatures {
  frames: number
  /** Sekunden je Zeitschritt */
  hop: number
  /** Zwölf Werte je Zeitschritt, C zuerst, auf Länge 1. Lauter Nullen bei Stille */
  chroma: Float32Array
  /** Was je Zeitschritt lauter wird, über alle Frequenzen summiert */
  onsets: Float32Array
}

export interface Reduced {
  sound: Float32Array
  rate: number
}

/** Auf etwa 24 kHz, vorher gefiltert, damit Höhen nicht als falsche Töne zurückkommen. */
export function reduce(sound: Float32Array, rate: number): Reduced {
  const factor = Math.max(1, Math.round(rate / RATE))
  if (factor === 1) return { sound, rate }
  const reach = 8 * factor
  const taps = Float64Array.from({ length: 2 * reach + 1 }, (_, i) => {
    const x = ((i - reach) * 0.9) / factor
    return (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * Math.cos((Math.PI * (i - reach)) / (2 * reach + 2)) ** 2
  })
  const sum = taps.reduce((a, b) => a + b, 0)
  const out = new Float32Array(Math.floor(sound.length / factor))
  for (let i = 0; i < out.length; i++) {
    const first = i * factor - reach
    const from = Math.max(0, -first), to = Math.min(taps.length, sound.length - first)
    let v = 0
    for (let k = from; k < to; k++) v += sound[first + k] * taps[k]
    out[i] = v / sum
  }
  return { sound: out, rate: rate / factor }
}

/** So viele volle Zeitschritte passen ab `from` (Werte) in den Klang. */
export const framesFrom = ({ sound }: Reduced, from: number): number => Math.max(0, Math.floor((sound.length - from - SIZE) / HOP) + 1)

export function featuresOf(reduced: Reduced, from = 0, frames = framesFrom(reduced, from)): SoundFeatures {
  const { sound, rate } = reduced
  const chroma = new Float32Array(frames * 12)
  const onsets = new Float32Array(frames)
  const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE))
  const classes = Array.from({ length: SIZE / 2 }, (_, bin) => {
    const hz = (bin * rate) / SIZE
    return hz > LOW_HZ && hz < HIGH_HZ ? Math.round(69 + 12 * Math.log2(hz / 440)) % 12 : -1
  })
  let power = 0
  for (const v of sound) power += v * v
  const scale = power > 0 ? LEVEL / Math.sqrt(power / sound.length) : 0
  const fft = createFft(SIZE)
  const [re, im] = [new Float64Array(SIZE), new Float64Array(SIZE)]
  let before = new Float64Array(SIZE / 2), now = new Float64Array(SIZE / 2)

  const read = (frame: number, bin: number, strength: number) => {
    if (classes[bin] >= 0) chroma[frame * 12 + classes[bin]] += strength
    now[bin] = Math.log1p(strength * scale)
    if (frame > 0 && now[bin] > before[bin]) onsets[frame] += now[bin] - before[bin]
  }
  // Zwei Zeitschritte je Rechnung: Der zweite reist als Imaginärteil mit und lässt sich danach wieder trennen.
  for (let frame = 0; frame < frames; frame += 2) {
    const a = from + frame * HOP
    const pair = frame + 1 < frames
    for (let i = 0; i < SIZE; i++) {
      re[i] = sound[a + i] * window[i]
      im[i] = pair ? sound[a + HOP + i] * window[i] : 0
    }
    fft(re, im)
    for (const second of pair ? [0, 1] : [0]) {
      for (let bin = 1; bin < SIZE / 2; bin++) {
        const other = SIZE - bin
        const x = second ? im[bin] + im[other] : re[bin] + re[other]
        const y = second ? re[bin] - re[other] : im[bin] - im[other]
        read(frame + second, bin, Math.sqrt(x * x + y * y) / 2)
      }
      ;[before, now] = [now, before]
    }
  }
  toUnits(chroma)
  return { frames, hop: HOP / rate, chroma, onsets }
}

/** Je Zeitschritt auf Länge 1, Stille auf 0 */
function toUnits(chroma: Float32Array): void {
  const lengths = Array.from({ length: chroma.length / 12 }, (_, f) => Math.hypot(...chroma.subarray(f * 12, f * 12 + 12)))
  const quiet = lengths.reduce((a, b) => Math.max(a, b), 0) * QUIET
  lengths.forEach((length, f) => {
    for (let i = f * 12; i < f * 12 + 12; i++) chroma[i] = length > quiet ? chroma[i] / length : 0
  })
}

/** Vorlage und Fassung im selben Raster. `late`: So viele Sekunden später klingt es in der Fassung. */
export function alignedFeatures(template: Float32Array, take: Float32Array, rate: number, late: number): [SoundFeatures, SoundFeatures] {
  const [a, b] = [reduce(template, rate), reduce(take, rate)]
  const shift = Math.round(late * a.rate)
  const [fromA, fromB] = [Math.max(0, -shift), Math.max(0, shift)]
  const frames = Math.min(framesFrom(a, fromA), framesFrom(b, fromB))
  return [featuresOf(a, fromA, frames), featuresOf(b, fromB, frames)]
}
