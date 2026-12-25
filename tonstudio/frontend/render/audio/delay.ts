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
  /** Je Kanal ein Ring mit den letzten Werten. Wechselt der Eingang zwischen mono und stereo, klingt der Rest hier aus. Chromium
   *  verschluckt ihn dann, das ist mit Absicht nicht nachgebaut. */
  private readonly rings: Float32Array[]
  private readonly size: number
  private write = 0
  /** Zeit, zu der zuletzt etwas hereinkam */
  private sounded = 0
  /** Zeit, zu der zuletzt alle Kanäle gebraucht wurden */
  private wide = 0

  constructor(context: RenderClock, { delayTime = 0, maxDelayTime = 1, ...own }: DelayOptions = {}) {
    super(context, {}, own)
    if (!(maxDelayTime > 0 && maxDelayTime < 180)) throw new DOMException("maxDelayTime muss zwischen 0 und 180 Sekunden liegen", "NotSupportedError")
    this.delayTime = new AudioParam(context, 0, delayTime, { min: 0, max: maxDelayTime })
    this.size = Math.ceil(maxDelayTime * context.sampleRate) + BLOCK
    this.rings = [new Float32Array(this.size)]
  }

  protected process(): void {
    const input = this.inputs[0].pull(), times = this.delayTime.read(), { bus } = this.outputs[0]
    const { rings, size, write } = this
    if (input.data.length > rings.length) while (rings.length < input.data.length) rings.push(rings[0].slice())
    const { currentFrame, currentTime, sampleRate } = this.context
    if (input.data.length === rings.length) this.wide = (currentFrame + BLOCK) / sampleRate
    else if (this.wide + this.delayTime.maxValue < currentTime) rings.length = input.data.length
    if (!input.silent) this.sounded = (currentFrame + BLOCK) / sampleRate
    // Alles ist heraus. Der Ring bleibt dann wie in Chromium stehen: Von der Stelle hängt ab, wie Zwischenwerte gerundet werden.
    else if (this.sounded + this.delayTime.maxValue < currentTime) return bus.quiet(rings.length)
    this.write = (write + BLOCK) % size

    // Erst alles hineinschreiben, dann lesen: Der Eingang kann der eigene Ausgang sein.
    rings.forEach((ring, c) => {
      const from = input.data[Math.min(c, input.data.length - 1)]
      for (let i = 0, at = write; i < BLOCK; i++) {
        ring[at] = from[i]
        if (++at === size) at = 0
      }
    })
    const out = bus.open(rings.length), fixed = Math.fround(this.delayTime.level * sampleRate)
    for (let i = 0, at = write; i < BLOCK; i++, at = at + 1 === size ? 0 : at + 1) {
      const back = times ? Math.fround(times[i] * sampleRate) : fixed
      // Wie in Chromium mit 32 Bit gerundet: So treffen Zeiten, die ganze Werte meinen, auch genau einen.
      let place = Math.fround(at + Math.fround(size - back))
      if (place >= size) place -= size
      const a = Math.floor(place), share = place - a, b = a + 1 === size ? 0 : a + 1
      for (let c = 0; c < rings.length; c++) {
        const ring = rings[c]
        // Ohne Zwischenwert nicht mitrechnen, was erst danach kommt.
        out[c][i] = share === 0 ? ring[a] : ring[a] + (ring[b] - ring[a]) * share
      }
    }
  }
}
