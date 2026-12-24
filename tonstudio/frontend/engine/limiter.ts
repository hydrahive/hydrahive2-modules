// Limiter der Summe. Er steht hinter ihrem Regler, dahinter misst ein eigener Zug, was wirklich hinausgeht.
import type { Limiter as Settings } from "../edit/dynamicsModel"
import { dial } from "./gain"
import { Strip } from "./strip"

export class MasterLimiter {
  readonly input: AudioWorkletNode
  private readonly end: Strip
  private readonly dials: ((value: number) => void)[]
  private factor = 1

  constructor(ctx: BaseAudioContext, output: AudioNode, { ceiling_db, release_ms }: Settings) {
    this.end = new Strip(ctx, output, { gainDb: 0, pan: 0, audible: true })
    this.input = new AudioWorkletNode(ctx, "hh-limiter", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: "explicit", parameterData: { ceiling: ceiling_db, release: release_ms },
    })
    this.input.port.onmessage = ({ data }: MessageEvent<number>) => { this.factor = data }
    this.input.connect(this.end.input)
    const at = (name: string, start: number) => dial(ctx, this.input.parameters.get(name)!, start)
    this.dials = [at("ceiling", ceiling_db), at("release", release_ms)]
  }

  set({ ceiling_db, release_ms }: Settings): void {
    this.dials[0](ceiling_db)
    this.dials[1](release_ms)
  }

  /** So viel macht er gerade leiser, in dB: 0 oder negativ */
  get reduction(): number {
    return 20 * Math.log10(this.factor)
  }

  peak(): number {
    return this.end.peak()
  }

  dispose(): void {
    this.input.port.onmessage = null
    this.input.port.postMessage("end")
    this.input.disconnect()
    this.end.dispose()
  }
}
