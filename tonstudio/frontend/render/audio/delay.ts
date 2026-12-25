// Verzögerung mit geraden Zwischenwerten. In einer Schleife kommt ein Block dazu, siehe node.ts.
import { AudioNode, type NodeOptions } from "./node"
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"

export interface DelayOptions extends NodeOptions {
  delayTime?: number
  maxDelayTime?: number
}

export class DelayNode extends AudioNode {
  readonly delayTime: AudioParam
  /** Je Kanal ein Ring mit den letzten Werten. Kommt ein zweiter Kanal dazu, behält der Knoten ihn. */
  private readonly rings: Float32Array[]
  private readonly size: number
  private write = 0
  /** So viele Werte lang kam schon nichts mehr. Ab `size` ist der ganze Ring still. */
  private quietFor: number

  constructor(context: RenderClock, { delayTime = 0, maxDelayTime = 1, ...own }: DelayOptions = {}) {
    super(context, {}, own)
    if (!(maxDelayTime > 0 && maxDelayTime < 180)) throw new DOMException("maxDelayTime muss zwischen 0 und 180 Sekunden liegen", "NotSupportedError")
    this.delayTime = new AudioParam(context, 0, delayTime, { min: 0, max: maxDelayTime })
    this.size = Math.ceil(maxDelayTime * context.sampleRate) + BLOCK + 1
    this.rings = [new Float32Array(this.size)]
    this.quietFor = this.size
  }

  protected process(): void {
    const input = this.inputs[0].pull(), times = this.delayTime.read(), { bus } = this.outputs[0]
    const { rings, size, write } = this
    if (input.data.length > rings.length) while (rings.length < input.data.length) rings.push(rings[0].slice())
    this.quietFor = input.silent ? Math.min(size, this.quietFor + BLOCK) : 0
    if (this.quietFor >= size) return bus.quiet(rings.length)

    // Erst alles hineinschreiben, dann lesen: Der Eingang kann der eigene Ausgang sein.
    rings.forEach((ring, c) => {
      const from = input.data[Math.min(c, input.data.length - 1)]
      for (let i = 0, at = write; i < BLOCK; i++) {
        ring[at] = from[i]
        if (++at === size) at = 0
      }
    })
    const out = bus.open(rings.length), fixed = this.delayTime.level * this.context.sampleRate
    for (let i = 0; i < BLOCK; i++) {
      const back = times ? times[i] * this.context.sampleRate : fixed
      let place = write + i - back
      if (place < 0) place += size
      else if (place >= size) place -= size
      const first = Math.floor(place), share = place - first
      const a = first >= size ? 0 : first, b = a + 1 === size ? 0 : a + 1
      for (let c = 0; c < rings.length; c++) {
        const ring = rings[c]
        // Ohne Zwischenwert nicht mitrechnen, was erst danach kommt.
        out[c][i] = share === 0 ? ring[a] : ring[a] + (ring[b] - ring[a]) * share
      }
    }
    this.write = (write + BLOCK) % size
  }
}
