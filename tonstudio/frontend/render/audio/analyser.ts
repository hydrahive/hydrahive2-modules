// Pegelmesser der Kanalzüge. Im Render sieht niemand hin: Er reicht den Klang nur durch, seine Abfragen liefern Stille.
import { AudioNode, type NodeOptions } from "./node"
import type { RenderClock } from "./ports"

export interface AnalyserOptions extends NodeOptions {
  fftSize?: number
  minDecibels?: number
  maxDecibels?: number
  smoothingTimeConstant?: number
}

export class AnalyserNode extends AudioNode {
  fftSize: number
  minDecibels: number
  maxDecibels: number
  smoothingTimeConstant: number

  constructor(context: RenderClock, { fftSize = 2048, minDecibels = -100, maxDecibels = -30, smoothingTimeConstant = 0.8, ...own }: AnalyserOptions = {}) {
    super(context, {}, own)
    this.fftSize = fftSize
    this.minDecibels = minDecibels
    this.maxDecibels = maxDecibels
    this.smoothingTimeConstant = smoothingTimeConstant
  }

  get frequencyBinCount(): number {
    return this.fftSize / 2
  }

  getFloatTimeDomainData(to: Float32Array): void {
    to.fill(0)
  }

  /** Bei ganzen Zahlen liegt die Null in der Mitte. */
  getByteTimeDomainData(to: Uint8Array): void {
    to.fill(128)
  }

  getFloatFrequencyData(to: Float32Array): void {
    to.fill(-Infinity)
  }

  getByteFrequencyData(to: Uint8Array): void {
    to.fill(0)
  }

  protected process(): void {
    const input = this.inputs[0].pull(), { bus } = this.outputs[0]
    if (input.silent) return bus.quiet(input.data.length)
    bus.open(input.data.length).forEach((out, c) => out.set(input.data[c]))
  }
}
