// Quelle mit festem oder geplantem Wert
import { AudioNode } from "./node"
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"

/** Fester oder geplanter Wert als Klang */
export class ConstantSourceNode extends AudioNode {
  readonly offset: AudioParam
  private from = Infinity
  private to = Infinity

  constructor(context: RenderClock, { offset = 1 }: { offset?: number } = {}) {
    super(context, { inputs: 0 })
    this.offset = new AudioParam(context, 1, offset)
  }

  start(when = 0): void {
    if (this.from < Infinity) throw new DOMException("Die Quelle läuft schon", "InvalidStateError")
    this.from = frameOf(when, this.context)
  }

  stop(when = 0): void {
    if (this.from === Infinity) throw new DOMException("Die Quelle läuft noch nicht", "InvalidStateError")
    this.to = frameOf(when, this.context)
  }

  protected process(): void {
    const values = this.offset.read(), { currentFrame } = this.context, { bus } = this.outputs[0]
    const first = Math.max(0, this.from - currentFrame), end = Math.min(BLOCK, this.to - currentFrame)
    if (first >= end) return bus.quiet(1)
    const [out] = bus.open(1)
    for (let i = 0; i < BLOCK; i++) out[i] = i < first || i >= end ? 0 : values ? values[i] : this.offset.level
  }
}

/** Erster Abtastwert ab dieser Uhrzeit. Zeiten aus Kommazahlen liegen manchmal einen Hauch darüber. */
function frameOf(when: number, { sampleRate }: RenderClock): number {
  if (!(when >= 0)) throw new RangeError("Die Zeit muss mindestens 0 sein")
  return Math.ceil(when * sampleRate - 1e-6)
}
