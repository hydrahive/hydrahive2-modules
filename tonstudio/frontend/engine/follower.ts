// Seitenkette aus dem Pegel einer Audiospur. Der Worklet liefert die Absenkung als Klang, der zum Regler der Spur dazukommt.
import type { Sidechain } from "../edit/dynamicsModel"
import { dial, FADED_MS, isOffline, ramp } from "./gain"

export class Follower {
  private readonly ctx: BaseAudioContext
  private readonly node: AudioWorkletNode
  /** Blendet die Absenkung ein und aus */
  private readonly link: GainNode
  private readonly tap: AudioNode
  private readonly param: AudioParam
  private readonly dials: ((value: number) => void)[]

  constructor(ctx: BaseAudioContext, tap: AudioNode, param: AudioParam, { amount_db, attack_ms, release_ms }: Sidechain) {
    this.ctx = ctx
    this.tap = tap
    this.param = param
    this.node = new AudioWorkletNode(ctx, "hh-follower", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1], parameterData: { amount: amount_db, attack: attack_ms, release: release_ms },
    })
    this.link = new GainNode(ctx, { gain: isOffline(ctx) ? 1 : 0 })
    tap.connect(this.node).connect(this.link).connect(param)
    if (!isOffline(ctx)) ramp(ctx, this.link.gain, 1)
    const at = (name: string, start: number) => dial(ctx, this.node.parameters.get(name)!, start)
    this.dials = [at("amount", amount_db), at("attack", attack_ms), at("release", release_ms)]
  }

  fits(tap: AudioNode, param: AudioParam): boolean {
    return this.tap === tap && this.param === param
  }

  set({ amount_db, attack_ms, release_ms }: Sidechain): void {
    this.dials[0](amount_db)
    this.dials[1](attack_ms)
    this.dials[2](release_ms)
  }

  dispose(): void {
    ramp(this.ctx, this.link.gain, 0)
    setTimeout(() => {
      // Der Zug des Auslösers kann inzwischen selbst abgebaut sein.
      try { this.tap.disconnect(this.node) } catch { /* hängt schon nicht mehr daran */ }
      this.link.disconnect()
      this.node.port.postMessage("end")
    }, FADED_MS)
  }
}
