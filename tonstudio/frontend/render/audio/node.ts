// Knoten und Verbindungen. Gerechnet wird ziehend vom Ausgang her: Jeder Knoten holt sich seine Eingänge und rechnet je Block
// einmal. Schleifen lösen sich dabei wie in Chromium: Wer gerade schon rechnet, gibt seinen Ausgang vom vorigen Block her.
import type { CountMode, Interpretation } from "./channels"
import { AudioParam } from "./param"
import { Input, Output, type RenderClock } from "./ports"

export interface NodeOptions {
  channelCount?: number
  channelCountMode?: CountMode
  channelInterpretation?: Interpretation
}
export interface Shape extends Required<NodeOptions> {
  inputs: number
  outputs: number
}
const SHAPE: Shape = { inputs: 1, outputs: 1, channelCount: 2, channelCountMode: "max", channelInterpretation: "speakers" }

export abstract class AudioNode {
  readonly context: RenderClock
  readonly numberOfInputs: number
  readonly numberOfOutputs: number
  channelCount: number
  channelCountMode: CountMode
  channelInterpretation: Interpretation
  protected readonly inputs: readonly Input[]
  protected readonly outputs: readonly Output[]
  /** Block, der schon gerechnet ist oder gerade gerechnet wird */
  private done = -1

  /** `shape`: Eigenheiten des Bausteins, `own`: Angaben von außen */
  constructor(context: RenderClock, shape: Partial<Shape>, own: NodeOptions = {}) {
    const all = { ...SHAPE, ...shape }
    this.context = context
    this.numberOfInputs = all.inputs
    this.numberOfOutputs = all.outputs
    this.channelCount = own.channelCount ?? all.channelCount
    this.channelCountMode = own.channelCountMode ?? all.channelCountMode
    this.channelInterpretation = own.channelInterpretation ?? all.channelInterpretation
    this.inputs = Array.from({ length: all.inputs }, () => new Input(this))
    this.outputs = Array.from({ length: all.outputs }, () => new Output(this))
  }

  /** Rechnet den jetzigen Block, wenn er noch fehlt. */
  pull(): void {
    const { currentFrame } = this.context
    if (this.done === currentFrame) return
    // Zuerst merken: Kommt eine Schleife hier wieder an, gilt der alte Ausgang.
    this.done = currentFrame
    this.process()
  }

  /** Holt die Eingänge und beschreibt die Ausgänge, diese erst nach dem Holen. */
  protected abstract process(): void

  connect(target: AudioNode, output?: number, input?: number): AudioNode
  connect(target: AudioParam, output?: number): void
  connect(target: AudioNode | AudioParam, output = 0, input = 0): AudioNode | void {
    const from = this.output(output)
    if (target instanceof AudioParam) {
      from.targets.add(target)
      target.sources.add(from)
      return
    }
    if (target.context !== this.context) throw new DOMException("Knoten aus verschiedenen Kontexten lassen sich nicht verbinden", "InvalidAccessError")
    const to = target.inputs[input] as Input | undefined
    if (!to) throw new DOMException(`Diesen Eingang gibt es nicht: ${input}`, "IndexSizeError")
    from.targets.add(to)
    to.sources.add(from)
    return target
  }

  /** Ohne Angabe von allem. Eine Zahl meint einen Ausgang, ein Ziel lässt sich auf Aus- und Eingang eingrenzen. */
  disconnect(target?: AudioNode | AudioParam | number, output?: number, input?: number): void {
    const wanted = typeof target === "number" ? target : output
    const all = target === undefined || typeof target === "number"
    let found = all
    for (const from of wanted === undefined ? this.outputs : [this.output(wanted)]) {
      for (const to of from.targets) {
        if (!all && to !== target && !(to instanceof Input && to.node === target && (input === undefined || target.inputs[input] === to))) continue
        found = true
        from.targets.delete(to)
        to.sources.delete(from)
      }
    }
    if (!found) throw new DOMException("Diese Verbindung gibt es nicht", "InvalidAccessError")
  }

  private output(index: number): Output {
    const found = this.outputs[index] as Output | undefined
    if (!found) throw new DOMException(`Diesen Ausgang gibt es nicht: ${index}`, "IndexSizeError")
    return found
  }
}
