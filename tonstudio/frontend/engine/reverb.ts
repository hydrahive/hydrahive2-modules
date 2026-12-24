// Hall des Songs: Vorverzögerung und Faltung mit einem gerechneten Raum. Derselbe Startwert ergibt immer denselben Raum,
// Wiedergabe und Render klingen gleich.
import { seededRandom } from "../core/random"
import type { AllReturns } from "../edit/effectModel"
import { dbToGain, dial, FADED_MS, ramp } from "./gain"

type Values = AllReturns["reverb"]
/** Neue Räume rechnet er erst, wenn der Regler kurz ruht: Zehn Sekunden Hall sind fast eine Million Werte. */
const REST_MS = 120
/** Nach `length_s` ist der Hall um 60 dB leiser. */
const FALL = Math.log(1000)
/** Mit dieser Rate entsteht der Raum immer. Rauschen mit einem Wert je Abtastwert ergäbe sonst bei jeder Rate einen anderen: Ein
 * Export mit 48 kHz klänge anders als die Wiedergabe mit 44,1. */
const ROOM_RATE = 48_000
/** So viele Nachbarn auf jeder Seite zählen beim Umrechnen */
const REACH = 16

/**
 * Raumantwort je Seite: abklingendes Rauschen, dumpfer durch `damping_hz`. Ohne Dämpfung hätte jede Seite Energie 1: Jede
 * Länge ist gleich laut, und die Dämpfung nimmt nur Höhen weg.
 */
export function room({ length_s, damping_hz }: Pick<Values, "length_s" | "damping_hz">, sampleRate: number): Float32Array<ArrayBuffer>[] {
  const length = Math.max(1, Math.round(length_s * ROOM_RATE))
  const soft = 1 - Math.exp((-2 * Math.PI * damping_hz) / ROOM_RATE)
  return [1, 2].map((seed) => {
    const random = seededRandom(seed)
    const out = new Float32Array(length)
    let last = 0
    let energy = 0
    for (let i = 0; i < length; i++) {
      const noise = random() * 2 - 1, fall = Math.exp((-FALL * i) / length)
      last += soft * (noise - last)
      out[i] = last * fall
      energy += (noise * fall) ** 2
    }
    const scale = 1 / Math.sqrt(energy || 1)
    return atRate(out.map((v) => v * scale), sampleRate)
  })
}

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)

/** Derselbe Raum mit einer anderen Rate, gleich laut nach der Faltung. Die Stellen zwischen den Werten wiederholen sich, deshalb
 * reichen wenige Filter: 147 von 48 auf 44,1 kHz. */
function atRate(side: Float32Array<ArrayBuffer>, sampleRate: number): Float32Array<ArrayBuffer> {
  if (sampleRate === ROOM_RATE) return side
  const rate = Math.round(sampleRate), common = gcd(ROOM_RATE, rate), up = rate / common, down = ROOM_RATE / common
  const step = down / up, band = Math.min(1, 1 / step), reach = REACH / band, half = Math.ceil(reach)
  const filters: Float64Array[] = []
  const filter = (part: number) => Float64Array.from({ length: 2 * half + 1 }, (_, j) => {
    const off = part / up + half - j, x = Math.PI * band * off
    return Math.abs(off) > reach ? 0 : (x === 0 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((Math.PI * off) / reach)) * band * step
  })
  const out = new Float32Array(Math.max(1, Math.round(side.length / step)))
  for (let i = 0; i < out.length; i++) {
    const part = (i * down) % up, first = (i * down - part) / up - half
    const weights = (filters[part] ??= filter(part))
    let sum = 0
    for (let j = Math.max(0, -first), last = Math.min(2 * half, side.length - 1 - first); j <= last; j++) sum += side[first + j] * weights[j]
    out[i] = sum
  }
  return out
}

/** Der zuletzt gerechnete Raum: Jeder Start und jeder Sprung braucht ihn wieder (`Returns.hush`). */
let latest: { name: string; buffer: AudioBuffer } | null = null
function roomBuffer(ctx: BaseAudioContext, values: Values): AudioBuffer {
  const name = `${values.length_s} ${values.damping_hz} ${ctx.sampleRate}`
  if (latest?.name === name) return latest.buffer
  const sides = room(values, ctx.sampleRate)
  const buffer = ctx.createBuffer(2, sides[0].length, ctx.sampleRate)
  sides.forEach((side, i) => buffer.copyToChannel(side, i))
  latest = { name, buffer }
  return buffer
}

export class Reverb {
  readonly input: GainNode
  private readonly ctx: BaseAudioContext
  private readonly delay: DelayNode
  private readonly level: GainNode
  private readonly dials: ((v: number) => void)[]
  private values: Values
  private hall: { node: ConvolverNode; link: GainNode }
  private rest: ReturnType<typeof setTimeout> | undefined
  private readonly fading = new Map<Reverb["hall"], ReturnType<typeof setTimeout>>()

  constructor(ctx: BaseAudioContext, output: AudioNode, values: Values) {
    this.ctx = ctx
    this.values = values
    this.input = new GainNode(ctx, { channelCount: 2, channelCountMode: "explicit" })
    this.delay = new DelayNode(ctx, { delayTime: values.predelay_ms / 1000, maxDelayTime: 0.3 })
    this.level = new GainNode(ctx, { gain: dbToGain(values.gain_db) })
    this.dials = [dial(ctx, this.delay.delayTime, values.predelay_ms / 1000), dial(ctx, this.level.gain, dbToGain(values.gain_db))]
    this.input.connect(this.delay)
    this.level.connect(output)
    this.hall = this.build(1)
  }

  set(values: Values): void {
    const { length_s, damping_hz } = this.values
    this.values = values
    this.dials[0](values.predelay_ms / 1000)
    this.dials[1](dbToGain(values.gain_db))
    if (values.length_s === length_s && values.damping_hz === damping_hz) return
    clearTimeout(this.rest)
    this.rest = setTimeout(() => this.renew(), REST_MS)
  }

  private renew(): void {
    const old = this.hall
    this.hall = this.build(0)
    ramp(this.ctx, this.hall.link.gain, 1)
    ramp(this.ctx, old.link.gain, 0)
    this.fading.set(old, setTimeout(() => { this.fading.delete(old); this.drop(old) }, FADED_MS))
  }

  private build(gain: number): Reverb["hall"] {
    const node = new ConvolverNode(this.ctx, { buffer: roomBuffer(this.ctx, this.values), disableNormalization: true })
    const link = new GainNode(this.ctx, { gain })
    this.delay.connect(node).connect(link).connect(this.level)
    return { node, link }
  }

  private drop({ node, link }: Reverb["hall"]): void {
    this.delay.disconnect(node)
    node.disconnect()
    link.disconnect()
  }

  dispose(): void {
    clearTimeout(this.rest)
    for (const timer of this.fading.values()) clearTimeout(timer)
    for (const hall of [...this.fading.keys(), this.hall]) this.drop(hall)
    this.fading.clear()
    for (const node of [this.input, this.delay, this.level]) node.disconnect()
  }
}
