// Regler eines Bausteins: ein fester oder geplanter Wert, dazu der Klang aller Knoten, die daran hängen.
import { Bus, mixInto } from "./channels"
import type { Output, RenderClock } from "./ports"
import { BLOCK, Timeline } from "./timeline"

export interface ParamOptions {
  min?: number
  max?: number
  /** Ein Wert je Block statt je Abtastwert */
  perBlock?: boolean
}

export class AudioParam {
  readonly defaultValue: number
  readonly minValue: number
  readonly maxValue: number
  readonly automationRate: "a-rate" | "k-rate"
  /** Was gerade daran hängt, siehe `AudioNode.connect` */
  readonly sources = new Set<Output>()
  /** Wert im jetzigen Block, wenn `read` `null` ergibt */
  level: number
  private readonly clock: RenderClock
  private readonly timeline: Timeline
  private readonly values = new Float32Array(BLOCK)
  private readonly sum = new Bus(1)

  constructor(clock: RenderClock, start: number, value = start, { min = -Infinity, max = Infinity, perBlock = false }: ParamOptions = {}) {
    this.clock = clock
    this.defaultValue = Math.fround(start)
    this.minValue = min
    this.maxValue = max
    this.automationRate = perBlock ? "k-rate" : "a-rate"
    // Wie im Browser mit 32 Bit: Bei Verzögerungen entscheidet das, zwischen welchen Werten gelesen wird.
    this.timeline = new Timeline(finite(value), clock.sampleRate)
    this.level = this.limit(this.timeline.level)
  }

  get value(): number {
    return this.limit(this.timeline.level)
  }

  /** Wirkt wie `setValueAtTime` zur jetzigen Zeit. Geplantes bleibt also stehen. */
  set value(value: number) {
    this.timeline.level = finite(value)
    if (!this.timeline.empty) this.setValueAtTime(value, this.clock.currentTime)
  }

  setValueAtTime(value: number, time: number): this {
    this.timeline.plan("set", finite(value), time, this.clock.currentTime)
    return this
  }

  linearRampToValueAtTime(value: number, time: number): this {
    this.timeline.plan("linear", finite(value), time, this.clock.currentTime)
    return this
  }

  exponentialRampToValueAtTime(value: number, time: number): this {
    if (finite(value) === 0) throw new RangeError("Eine exponentielle Rampe kann nicht bei 0 enden")
    this.timeline.plan("exponential", finite(value), time, this.clock.currentTime)
    return this
  }

  setTargetAtTime(value: number, time: number, timeConstant: number): this {
    this.timeline.plan("target", finite(value), time, this.clock.currentTime, timeConstant)
    return this
  }

  cancelScheduledValues(time: number): this {
    if (!(time >= 0)) throw new RangeError("Die Zeit muss mindestens 0 sein")
    this.timeline.cancel(time)
    return this
  }

  /** Genau einmal je Block aufrufen, auch wenn der Klang gerade still ist. `null`: überall derselbe Wert, er steht in `level`. */
  read(): Float32Array | null {
    const { values, sum } = this
    const moves = this.timeline.fill(values, this.clock.currentFrame)
    const added = this.sources.size > 0 && this.pull()
    if (this.automationRate === "k-rate" || (!moves && !added)) {
      this.level = this.limit((moves ? values[0] : this.timeline.level) + (added ? sum.data[0][0] : 0))
      return null
    }
    if (!moves) values.fill(this.timeline.level)
    if (added) for (let i = 0, more = sum.data[0]; i < BLOCK; i++) values[i] += more[i]
    if (this.minValue > -Infinity || this.maxValue < Infinity) for (let i = 0; i < BLOCK; i++) values[i] = this.limit(values[i])
    return values
  }

  /** Mischt die Knoten auf mono. `false`: Von ihnen kommt nur Stille. */
  private pull(): boolean {
    for (const { node } of this.sources) node.pull()
    this.sum.quiet(1)
    for (const { bus } of this.sources) mixInto(this.sum, bus, "speakers")
    return !this.sum.silent
  }

  private limit(value: number): number {
    return Math.fround(Math.min(this.maxValue, Math.max(this.minValue, value)))
  }
}

function finite(value: number): number {
  if (!Number.isFinite(value)) throw new TypeError("Ein Regler braucht eine endliche Zahl")
  return Math.fround(value)
}
