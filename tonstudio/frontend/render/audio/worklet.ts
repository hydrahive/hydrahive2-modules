// Knoten, dessen Klang ein Prozessor aus einer Worklet-Datei rechnet. Er läuft im selben Thread wie der Render.
import type { Bus } from "./channels"
import type { OfflineAudioContext } from "./context"
import { Port } from "./messagePort"
import { AudioNode, type NodeOptions } from "./node"
import { AudioParam } from "./param"
import { BLOCK } from "./timeline"
import { construct, enter, type Processor, type Sides } from "./workletScope"

export { AudioWorklet, AudioWorkletProcessor } from "./workletScope"

export interface WorkletOptions extends NodeOptions {
  numberOfInputs?: number
  numberOfOutputs?: number
  outputChannelCount?: number[]
  parameterData?: Record<string, number>
  processorOptions?: unknown
}
const MAX_CHANNELS = 32

export class AudioWorkletNode extends AudioNode {
  readonly parameters: ReadonlyMap<string, AudioParam>
  readonly port: Port
  private readonly name: string
  private readonly processor: Processor
  /** Kanäle je Ausgang, `null`: so viele wie der Eingang */
  private readonly sizes: readonly number[] | null
  private readonly heard: Sides[]
  private readonly values: Record<string, Float32Array> = {}
  /** Für Regler, die im Block gleich bleiben */
  private readonly single = new Map<string, Float32Array>()
  private ended = false

  constructor(context: OfflineAudioContext, name: string, options: WorkletOptions = {}) {
    const { numberOfInputs = 1, numberOfOutputs = 1, outputChannelCount, parameterData = {}, processorOptions, channelCount, channelCountMode, channelInterpretation } = options
    const kind = context.audioWorklet.processors.get(name)
    if (!kind) throw new DOMException(`Den Prozessor „${name}“ gibt es nicht, seine Datei muss vorher mit addModule geladen sein`, "InvalidStateError")
    if (numberOfInputs === 0 && numberOfOutputs === 0) throw new DOMException("Ein Worklet braucht einen Ein- oder Ausgang", "NotSupportedError")
    if (outputChannelCount && outputChannelCount.length !== numberOfOutputs) throw new DOMException("outputChannelCount braucht eine Zahl je Ausgang", "IndexSizeError")
    if (outputChannelCount?.some((n) => !(n >= 1 && n <= MAX_CHANNELS))) throw new DOMException(`Ein Ausgang hat 1 bis ${MAX_CHANNELS} Kanäle`, "NotSupportedError")
    super(context, { inputs: numberOfInputs, outputs: numberOfOutputs }, { channelCount, channelCountMode, channelInterpretation })
    this.name = name
    this.sizes = outputChannelCount ? [...outputChannelCount] : numberOfInputs === 1 && numberOfOutputs === 1 ? null : new Array<number>(numberOfOutputs).fill(1)
    this.heard = this.inputs.map(() => [])
    const parameters = new Map<string, AudioParam>()
    for (const { name: id, defaultValue = 0, minValue, maxValue, automationRate } of kind.parameterDescriptors ?? []) {
      parameters.set(id, new AudioParam(context, defaultValue, parameterData[id], { min: minValue, max: maxValue, perBlock: automationRate === "k-rate" }))
      this.single.set(id, new Float32Array(1))
    }
    this.parameters = parameters
    const failed = (e: unknown) => context.stop(this.failure(e))
    const [mine, theirs] = Port.pair({ failed }, { failed, before: () => enter(context) })
    this.port = mine
    // Wie im Browser bekommt der Prozessor eine Kopie der Angaben.
    const given = structuredClone({ numberOfInputs, numberOfOutputs, outputChannelCount, parameterData, processorOptions })
    this.processor = construct(kind, given, theirs, context)
    context.alsoPull(this)
  }

  /** Hängt nichts dahinter? Dann rechnet der Kontext ihn trotzdem, etwa eine Messung, die nur Nachrichten schickt. */
  get loose(): boolean {
    return this.outputs.every(({ targets }) => targets.size === 0)
  }

  protected process(): void {
    if (this.ended) {
      this.outputs.forEach(({ bus }) => bus.quiet(bus.data.length))
      return
    }
    // Erst alles holen, dann die Ausgänge öffnen: In einer Schleife sind es dieselben Felder.
    this.inputs.forEach((input, i) => { this.heard[i] = input.sources.size > 0 ? copyOf(input.pull(), this.heard[i]) : [] })
    for (const [id, param] of this.parameters) {
      const moving = param.read(), single = this.single.get(id)!
      if (!moving) single[0] = param.level
      this.values[id] = moving ?? single
    }
    const outputs = this.outputs.map(({ bus }, i) => {
      const sides = bus.open(this.sizes?.[i] ?? Math.max(1, this.heard[0].length))
      for (const side of sides) side.fill(0)
      return sides
    })
    enter(this.context)
    try {
      this.ended = !this.processor.process(this.heard, outputs, this.values)
    } catch (e) {
      throw this.failure(e)
    }
    // Stille Ausgänge als still merken, das spart den Knoten dahinter das Rechnen.
    for (const { bus } of this.outputs) if (bus.data.every(isQuiet)) bus.quiet(bus.data.length)
  }

  private failure(cause: unknown): Error {
    return new Error(`Der Prozessor „${this.name}“ ist gescheitert: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
  }
}

function copyOf({ data }: Bus, to: Sides): Sides {
  const sides = to.length === data.length ? to : data.map(() => new Float32Array(BLOCK))
  data.forEach((side, c) => sides[c].set(side))
  return sides
}

function isQuiet(side: Float32Array): boolean {
  for (let i = 0; i < BLOCK; i++) if (side[i] !== 0) return false
  return true
}
