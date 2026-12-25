// Hall: Klang in einem Raum, der als Puffer vorliegt. Gerechnet wird in convolution.ts.
import type { AudioBuffer } from "./buffer"
import { Convolution } from "./convolution"
import { AudioNode, type NodeOptions } from "./node"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"

export interface ConvolverOptions extends NodeOptions {
  buffer?: AudioBuffer | null
  disableNormalization?: boolean
}

export class ConvolverNode extends AudioNode {
  /** Gilt erst für den nächsten Raum, wie im Browser. */
  normalize: boolean
  private room: AudioBuffer | null = null
  private work: Convolution | null = null
  /** Blöcke, die der Raum noch nachklingt */
  private left = 0

  constructor(context: RenderClock, { buffer = null, disableNormalization = false, ...own }: ConvolverOptions = {}) {
    super(context, { channelCountMode: "clamped-max" }, own)
    this.normalize = !disableNormalization
    this.buffer = buffer
  }

  get buffer(): AudioBuffer | null {
    return this.room
  }

  set buffer(room: AudioBuffer | null) {
    if (room && room.numberOfChannels > 2) throw new DOMException(`Der Render ohne Browser kennt nur Räume mit einem oder zwei Kanälen, nicht ${room.numberOfChannels}`, "NotSupportedError")
    if (room && room.sampleRate !== this.context.sampleRate) throw new DOMException("Der Raum braucht die Abtastrate des Kontexts", "NotSupportedError")
    this.room = room
    this.left = 0
    const sides = room && Array.from({ length: room.numberOfChannels }, (_, c) => room.getChannelData(c))
    this.work = sides && new Convolution(sides, this.normalize ? evenLoudness(sides, this.context.sampleRate) : 1)
  }

  protected process(): void {
    const input = this.inputs[0].pull(), { bus } = this.outputs[0], { work, room } = this
    if (!work || !room) return bus.quiet(1)
    const width = Math.max(input.data.length, room.numberOfChannels)
    if (!input.silent) this.left = Math.ceil(room.length / BLOCK) + 1
    else if (this.left > 0 && --this.left === 0) work.clear()
    if (this.left === 0) return bus.quiet(width)
    // Der Eingang kann der eigene Ausgang sein. `run` liest ihn ganz, bevor es schreibt.
    const [a, b = a] = input.data, [left, right] = bus.open(width)
    work.run(a, b, left, right)
  }
}

/** Faktor, mit dem verschiedene Räume etwa gleich laut klingen. Formel der Norm, aber wie Chromium mit genau −58 dB statt 0,00125 */
function evenLoudness(sides: readonly Float32Array[], sampleRate: number): number {
  let sum = 0
  for (const side of sides) for (const v of side) sum += v * v
  const power = Math.max(0.000125, Math.sqrt(sum / (sides.length * sides[0].length)))
  return ((1 / power) * 10 ** (-58 / 20) * 44100) / sampleRate
}
