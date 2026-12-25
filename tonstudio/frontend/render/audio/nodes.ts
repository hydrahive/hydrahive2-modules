// Einfache Bausteine, Namen und Angaben wie im Browser. Jeder liest seine Regler in jedem Block, auch wenn gerade nichts klingt:
// Sonst bliebe ihr Verlauf stehen.
import { AudioNode, type NodeOptions } from "./node"
import { AudioParam } from "./param"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"

export { ConstantSourceNode } from "./constant"
export { DelayNode, type DelayOptions } from "./delay"

export class GainNode extends AudioNode {
  readonly gain: AudioParam

  constructor(context: RenderClock, { gain = 1, ...own }: NodeOptions & { gain?: number } = {}) {
    super(context, {}, own)
    this.gain = new AudioParam(context, 1, gain)
  }

  protected process(): void {
    const input = this.inputs[0].pull(), gains = this.gain.read(), { level } = this.gain, { bus } = this.outputs[0]
    if (input.silent || (!gains && level === 0)) return bus.quiet(input.data.length)
    bus.open(input.data.length).forEach((out, c) => {
      const from = input.data[c]
      if (gains) for (let i = 0; i < BLOCK; i++) out[i] = from[i] * gains[i]
      else for (let i = 0; i < BLOCK; i++) out[i] = from[i] * level
    })
  }
}

/** Jeder Kanal bekommt einen eigenen Ausgang. */
export class ChannelSplitterNode extends AudioNode {
  constructor(context: RenderClock, { numberOfOutputs = 6 }: { numberOfOutputs?: number } = {}) {
    super(context, { outputs: numberOfOutputs, channelCount: numberOfOutputs, channelCountMode: "explicit", channelInterpretation: "discrete" })
  }

  protected process(): void {
    const input = this.inputs[0].pull()
    this.outputs.forEach(({ bus }, c) => {
      if (input.silent) bus.quiet(1)
      else bus.open(1)[0].set(input.data[c])
    })
  }
}

/** Jeder Eingang wird ein Kanal. */
export class ChannelMergerNode extends AudioNode {
  constructor(context: RenderClock, { numberOfInputs = 6 }: { numberOfInputs?: number } = {}) {
    super(context, { inputs: numberOfInputs, channelCount: 1, channelCountMode: "explicit" })
  }

  protected process(): void {
    const sides = this.inputs.map((input) => input.pull()), { bus } = this.outputs[0]
    if (sides.every((s) => s.silent)) return bus.quiet(sides.length)
    bus.open(sides.length).forEach((out, c) => out.set(sides[c].data[0]))
  }
}

/** Panorama mit gleicher Leistung. Mono verteilt sich auf beide Seiten, bei Stereo wandert nur die abgewandte Seite hinüber. */
export class StereoPannerNode extends AudioNode {
  readonly pan: AudioParam

  constructor(context: RenderClock, { pan = 0, ...own }: NodeOptions & { pan?: number } = {}) {
    super(context, { channelCountMode: "clamped-max" }, own)
    this.pan = new AudioParam(context, 0, pan, { min: -1, max: 1 })
  }

  protected process(): void {
    const input = this.inputs[0].pull(), pans = this.pan.read(), { bus } = this.outputs[0]
    if (input.silent) return bus.quiet(2)
    const [left, right] = bus.open(2), [a, b] = input.data
    let pan = this.pan.level, near = 0, far = 0
    const turn = () => {
      const x = b ? (pan <= 0 ? pan + 1 : pan) : (pan + 1) / 2
      near = Math.cos((x * Math.PI) / 2)
      far = Math.sin((x * Math.PI) / 2)
    }
    turn()
    for (let i = 0; i < BLOCK; i++) {
      if (pans && pans[i] !== pan) {
        pan = pans[i]
        turn()
      }
      // Erst beide lesen: Hängt der Knoten an sich selbst, sind Ein- und Ausgang dasselbe Feld.
      const l = a[i], r = b ? b[i] : 0
      if (!b) {
        left[i] = l * near
        right[i] = l * far
      } else if (pan <= 0) {
        left[i] = l + r * near
        right[i] = r * far
      } else {
        left[i] = l * near
        right[i] = r + l * far
      }
    }
  }
}
