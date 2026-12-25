// Kontext des Renders: hält die Uhr, zieht Block für Block am Ausgang und macht an geplanten Stellen halt.
import { AudioBuffer } from "./buffer"
import { AudioNode } from "./node"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"
import type { AudioWorkletNode } from "./worklet"
import { AudioWorklet } from "./workletScope"

/** So lange rechnet er höchstens am Stück. Dazwischen kommen Zeitgeber und Nachrichten dran, etwa für den Fortschritt. */
const BREATH_MS = 50

export interface ContextOptions {
  numberOfChannels?: number
  length: number
  sampleRate: number
}

/** Letzter Knoten. Was bei ihm ankommt, steht im Ergebnis. */
export class AudioDestinationNode extends AudioNode {
  private readonly result: AudioBuffer

  constructor(context: RenderClock, result: AudioBuffer) {
    super(context, { channelCount: result.numberOfChannels, channelCountMode: "explicit" })
    this.result = result
  }

  protected process(): void {
    const input = this.inputs[0].pull()
    if (input.silent) return
    const { currentFrame } = this.context, rest = this.result.length - currentFrame
    input.data.forEach((side, c) => this.result.copyToChannel(rest < BLOCK ? side.subarray(0, rest) : side, c, currentFrame))
  }
}

export class OfflineAudioContext implements RenderClock {
  readonly length: number
  readonly sampleRate: number
  readonly destination: AudioDestinationNode
  readonly audioWorklet: AudioWorklet = new AudioWorklet(this)
  state: "suspended" | "running" | "closed" = "suspended"
  currentFrame = 0
  private readonly result: AudioBuffer
  private started = false
  /** Geplante Halte: Blockanfang → Bescheid geben */
  private readonly halts = new Map<number, () => void>()
  private readonly worklets: AudioWorkletNode[] = []
  /** Grund, aus dem der Render endet, siehe `stop` */
  private broken: { reason: unknown } | null = null
  /** Lässt einen Halt weiterlaufen */
  private go: (() => void) | null = null

  constructor(options: ContextOptions)
  constructor(numberOfChannels: number, length: number, sampleRate: number)
  constructor(first: ContextOptions | number, length = 0, sampleRate = 0) {
    const { numberOfChannels = 1, ...rest } = typeof first === "number" ? { numberOfChannels: first, length, sampleRate } : first
    this.result = new AudioBuffer({ ...rest, numberOfChannels })
    this.length = this.result.length
    this.sampleRate = rest.sampleRate
    this.destination = new AudioDestinationNode(this, this.result)
  }

  get currentTime(): number {
    return this.currentFrame / this.sampleRate
  }

  createBuffer(numberOfChannels: number, length: number, sampleRate: number): AudioBuffer {
    return new AudioBuffer({ numberOfChannels, length, sampleRate })
  }

  async startRendering(): Promise<AudioBuffer> {
    if (this.started) throw new DOMException("Ein Kontext rechnet nur einmal", "InvalidStateError")
    this.started = true
    this.state = "running"
    try {
      // Was schon an Worklets geschickt ist, kommt vor dem ersten Block an.
      await pause()
      let breath = performance.now()
      while (this.currentFrame < this.length) {
        const reached = this.halts.get(this.currentFrame)
        if (reached) await this.halt(reached)
        if (this.broken) break
        this.destination.pull()
        for (const node of this.worklets) if (node.loose) node.pull()
        this.currentFrame += BLOCK
        if (performance.now() - breath < BREATH_MS) continue
        await pause()
        breath = performance.now()
      }
      // Auch Meldungen aus den letzten Blöcken zustellen
      await pause()
      if (this.broken) throw this.broken.reason
    } finally {
      this.state = "closed"
    }
    return this.result
  }

  /** Beendet den Render vorzeitig, `startRendering` scheitert dann mit diesem Grund. Der erste gilt. */
  stop(reason: unknown): void {
    this.broken ??= { reason }
    this.go?.()
  }

  /** Worklets rechnen auch, wenn nichts an ihnen hängt. */
  alsoPull(node: AudioWorkletNode): void {
    this.worklets.push(node)
  }

  private async halt(reached: () => void): Promise<void> {
    this.halts.delete(this.currentFrame)
    this.state = "suspended"
    await new Promise<void>((resolve) => {
      this.go = resolve
      reached()
    })
    this.go = null
  }

  /** Hält am nächsten Blockanfang ab `time`. Das Versprechen erfüllt sich dort, weiter geht es erst mit `resume`. */
  suspend(time: number): Promise<void> {
    const frame = Math.ceil((time * this.sampleRate - 1e-6) / BLOCK) * BLOCK
    const past = this.started && frame <= this.currentFrame
    if (!(time >= 0) || past || frame >= this.length || this.halts.has(frame)) {
      return Promise.reject(new DOMException(`Bei ${time} s lässt sich nicht halten: vorbei, hinter dem Ende oder schon geplant`, "InvalidStateError"))
    }
    return new Promise<void>((resolve) => { this.halts.set(frame, resolve) })
  }

  resume(): Promise<void> {
    if (!this.go) return Promise.reject(new DOMException("Der Kontext hält gerade nicht", "InvalidStateError"))
    this.state = "running"
    this.go()
    return Promise.resolve()
  }
}

/** Lässt Zeitgeber und Nachrichten dran */
const pause = () => new Promise<void>((resolve) => { setTimeout(resolve) })
