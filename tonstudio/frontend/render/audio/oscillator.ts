// Sinus als Klang oder zum Steuern eines Reglers. Phase und Zwischenwerte laufen wie in Chromium (oscillator_handler.cc und
// periodic_wave_handler.cc), der Code ist eigener. Die Werte sind in sources.test.ts verglichen.
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { ScheduledSourceNode } from "./scheduled"

export interface OscillatorOptions {
  type?: OscillatorType
  frequency?: number
  detune?: number
}

const f = Math.fround
/** Ab diesem Schritt liest Chromium gerade zwischen zwei Werten der Tabelle. Darunter trifft es den Sinus auf 32 Bit genau. */
const COARSE = 0.3
/** Stufen je Oktave, in denen Chromium hohe Obertöne weglässt */
const BANDS = 3
const tables = new Map<number, Float32Array>()

/** Eine Schwingung. Der letzte Wert wiederholt den ersten. */
function table(size: number): Float32Array {
  let found = tables.get(size)
  if (!found) tables.set(size, found = Float32Array.from({ length: size + 1 }, (_, i) => Math.sin((2 * Math.PI * (i % size)) / size)))
  return found
}

export class OscillatorNode extends ScheduledSourceNode {
  readonly type = "sine"
  readonly frequency: AudioParam
  readonly detune: AudioParam
  private readonly wave: Float32Array
  /** Schwingungslänge in Tabellenwerten und Schritt je Hertz */
  private readonly size: number
  private readonly scale: number
  /** Stelle in der Tabelle */
  private phase = 0

  constructor(context: RenderClock, { type = "sine", frequency = 440, detune = 0 }: OscillatorOptions = {}) {
    if (type !== "sine") throw new DOMException(`Der Render ohne Browser kann beim Oszillator nur „sine“, nicht „${type}“`, "NotSupportedError")
    super(context)
    const { sampleRate } = context, half = sampleRate / 2, top = 1200 * Math.log2(3.4028234663852886e38)
    this.frequency = new AudioParam(context, 440, frequency, { min: -half, max: half })
    this.detune = new AudioParam(context, 0, detune, { min: -top, max: top })
    this.size = sampleRate <= 24000 ? 2048 : sampleRate <= 88200 ? 4096 : 16384
    this.scale = f(this.size / sampleRate)
    this.wave = table(this.size)
  }

  protected process(): void {
    const pitches = this.frequency.read(), cents = this.detune.read(), span = this.span(), { bus } = this.outputs[0]
    if (!span) return bus.quiet(1)
    const [out] = bus.open(1), { first, end, late } = span, moves = pitches !== null || cents !== null
    out.fill(0)
    let step = this.step(pitches, cents, 0), level = this.level(step)
    // Beginnt er zwischen zwei Abtastwerten, ist er beim ersten schon ein Stück weiter.
    if (late !== 0 && !moves) this.phase = this.wrap(late * step)
    const begin = this.phase
    for (let i = first; i < end; i++) {
      if (moves && i > first) {
        // Chromium zählt die Werte der Regler ab dem ersten Ton, nicht ab dem Blockanfang.
        step = this.step(pitches, cents, i - first)
        level = this.level(step)
      }
      out[i] = level * this.at(Math.abs(step))
      this.phase = this.wrap(this.phase + step)
    }
    // Gegen Rundungsfehler, wie dort nur bei großen Schritten
    if (!moves && step >= COARSE) this.phase = this.wrap(begin + f((end - first) * step))
  }

  /** Weg in der Tabelle je Abtastwert. Die Reihenfolge der Rundungen entscheidet, wie die Phase über Minuten wandert. */
  private step(pitches: Float32Array | null, cents: Float32Array | null, i: number): number {
    const half = this.context.sampleRate / 2, inside = (v: number) => Math.min(half, Math.max(-half, v))
    const bend = f(2 ** f((cents ? cents[i] : this.detune.level) / 1200))
    if (pitches && !cents) return f(inside(pitches[i]) * f(this.scale * bend))
    return f(inside(f((pitches ? pitches[i] : this.frequency.level) * bend)) * this.scale)
  }

  /** Kurz vor der halben Abtastrate wird er leiser, dort ist er still. */
  private level(step: number): number {
    const ranges = BANDS * Math.log2(this.size), pitch = 1 + BANDS * Math.log2(Math.abs(step) || 0.5)
    return Math.min(1, Math.max(0, ranges - 2 - pitch))
  }

  private at(step: number): number {
    const { phase, wave, size } = this
    if (step < COARSE) return Math.sin((2 * Math.PI * phase) / size)
    const i = Math.floor(phase), share = f(phase) - i
    return wave[i] + share * (wave[i + 1] - wave[i])
  }

  private wrap(phase: number): number {
    return phase - Math.floor(phase / this.size) * this.size
  }
}
