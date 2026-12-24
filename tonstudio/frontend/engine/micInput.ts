// Offenes Mikrofon an einem AudioContext: Pegel, Mithören und Aufnahme auf ein Band. Nichts davon geht in die Summe des
// Motors. Das Mithören geht wie der Klick direkt zum Ausgang, Export und Render rechnen in einem eigenen Kontext ohne Mikrofon.
import { captureUrl } from "../workletUrl"
import { addWorklet } from "./library"
import { MicError } from "./micErrors"
import type { Microphone } from "./microphone"
import { Tape, type CaptureBlock } from "./tape"

/** So viel von vor dem Start kommt mit aufs Band: Ein negativer Ausgleich greift davor zurück. */
const PREROLL_S = 0.5
/** So lange wartet das Ende höchstens auf den letzten Klang, falls die Uhr steht */
const PATIENCE_MS = 500
const FADE_S = 0.01

export interface Recording {
  readonly tape: Tape
  /** Kommt genau einmal, wenn die Aufnahme zu Ende ist. Mit Fehler endete sie von selbst, das Band ist trotzdem brauchbar. */
  readonly done: Promise<MicError | null>
  /** Beendet sie, sobald das Band bis zu dieser Uhrzeit des AudioContext reicht. Ohne Angabe bis jetzt. */
  finish(until?: number): Promise<MicError | null>
}

class Run implements Recording {
  readonly tape: Tape
  readonly done: Promise<MicError | null>
  private resolve!: (error: MicError | null) => void
  private readonly ctx: BaseAudioContext
  private readonly over: () => void
  private until = Infinity
  private error: MicError | null = null
  private timer: ReturnType<typeof setTimeout> | undefined
  private ended = false

  constructor(ctx: BaseAudioContext, tape: Tape, over: () => void) {
    this.ctx = ctx
    this.tape = tape
    this.over = over
    this.done = new Promise((resolve) => { this.resolve = resolve })
  }

  add(block: CaptureBlock): void {
    if (this.ended) return
    if (!this.tape.append(block)) this.end(this.error ?? new MicError("tape_full"))
    else if ((this.tape.startFrame ?? 0) + this.tape.frames >= this.until * this.tape.rate) this.end(this.error)
  }

  finish(until = this.ctx.currentTime, error: MicError | null = null): Promise<MicError | null> {
    if (this.ended) return this.done
    this.error ??= error
    this.until = Math.min(this.until, until)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.end(this.error), Math.max(0, this.until - this.ctx.currentTime) * 1000 + PATIENCE_MS)
    return this.done
  }

  end(error: MicError | null): void {
    if (this.ended) return
    this.ended = true
    clearTimeout(this.timer)
    this.over()
    this.resolve(error)
  }
}

export class MicInput {
  readonly mic: Microphone
  private readonly ctx: AudioContext
  private readonly source: MediaStreamAudioSourceNode
  private readonly capture: AudioWorkletNode
  private readonly monitor: GainNode
  private readonly off: () => void
  private recent: CaptureBlock[] = []
  private run: Run | null = null
  private closing: Promise<void> | null = null
  private flushed: () => void = () => undefined
  private heard = false

  constructor(ctx: AudioContext, mic: Microphone) {
    this.ctx = ctx
    this.mic = mic
    try {
      this.source = ctx.createMediaStreamSource(mic.stream)
    } catch (e) {
      throw new MicError("unsupported", e)
    }
    this.capture = new AudioWorkletNode(ctx, "hh-capture", {
      numberOfInputs: 1, numberOfOutputs: 1, channelCount: mic.channels, channelCountMode: "explicit", processorOptions: { channels: mic.channels } })
    this.capture.port.onmessage = ({ data }: MessageEvent<CaptureBlock | null>) => (data ? this.take(data) : this.flushed())
    this.monitor = new GainNode(ctx, { gain: 0 })
    // Der Ausgang des Worklets ist immer still. Ohne Weg zum Ausgang rechnen ihn manche Browser nicht.
    this.source.connect(this.capture).connect(ctx.destination)
    this.off = mic.onClose((error) => {
      void this.run?.finish(undefined, error)
      this.setMonitor(false)
    })
  }

  /** Spitzenpegel der letzten rund 90 ms */
  level(): number {
    return this.mic.closed ? 0 : Math.max(0, ...this.recent.slice(-2).map((b) => b.peak))
  }

  get monitoring(): boolean {
    return this.heard
  }

  /** Aus als Vorgabe: Über Lautsprecher pfeift es sofort. */
  setMonitor(on: boolean): void {
    if (this.heard === on || (on && (this.mic.closed || this.closing))) return
    this.heard = on
    if (on) this.source.connect(this.monitor).connect(this.ctx.destination)
    else this.source.disconnect(this.monitor)
    this.monitor.gain.cancelScheduledValues(this.ctx.currentTime)
    this.monitor.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, FADE_S / 3)
  }

  /** Beginnt sofort. Es läuft immer nur eine Aufnahme. */
  record(limitBytes?: number): Recording {
    if (this.run) return this.run
    const run = this.run = new Run(this.ctx, new Tape(this.ctx.sampleRate, this.mic.channels, limitBytes), () => { if (this.run === run) this.run = null })
    for (const block of this.recent) run.add(block)
    if (this.mic.closed || this.closing) run.end(this.mic.error ?? new MicError("audio_closed"))
    return run
  }

  /** Vor dem Schließen des AudioContext aufrufen. Eine laufende Aufnahme endet mit allem, was schon ankam. Das Mikrofon bleibt offen. */
  close(): Promise<void> {
    return this.closing ??= this.shut()
  }

  private async shut(): Promise<void> {
    this.setMonitor(false)
    this.off()
    await new Promise<void>((resolve) => {
      this.flushed = resolve
      setTimeout(resolve, PATIENCE_MS)
      this.capture.port.postMessage(null)
    })
    this.run?.end(this.mic.error ?? new MicError("audio_closed"))
    this.capture.port.onmessage = null
    this.source.disconnect()
    this.capture.disconnect()
    this.monitor.disconnect()
    this.recent = []
  }

  private take(block: CaptureBlock): void {
    this.recent.push(block)
    while ((block.frame - this.recent[0].frame) / this.ctx.sampleRate > PREROLL_S) this.recent.shift()
    this.run?.add(block)
  }
}

/** Hängt ein offenes Mikrofon an den Kontext der Wiedergabe. Schließt es sich beim Laden, kommt sein Fehler. */
export async function connectMicrophone(ctx: AudioContext, mic: Microphone): Promise<MicInput> {
  await addWorklet(ctx, [captureUrl])
  if (mic.closed) throw mic.error ?? new MicError("aborted")
  return new MicInput(ctx, mic)
}
