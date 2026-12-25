// Gemeinsames aller Quellen: Beginn, Ende und die Meldung danach. Zeiten rundet es wie Chromium (audio_scheduled_source_handler.cc
// und audio_utilities.cc), der Code ist eigener.
import { AudioNode } from "./node"
import type { RenderClock } from "./ports"
import { BLOCK } from "./timeline"

/** Klingender Teil eines Blocks */
export interface Span {
  first: number
  /** Hinter dem letzten klingenden Wert */
  end: number
  /** So weit liegt der gewünschte Beginn vor `first`, 0 bis 1. Nur im ersten Block, danach 0. */
  late: number
}

/** Zeit in Abtastwerten. Auf ein Tausendstel gerundet: Zeiten aus Kommazahlen liegen manchmal einen Hauch daneben. */
export const framesAt = (time: number, sampleRate: number): number => Math.round(time * sampleRate * 1024) / 1024

export abstract class ScheduledSourceNode extends AudioNode {
  /** Kommt genau einmal, in einer Pause des Kontexts, nie mitten im Block. */
  onended: ((event: { type: "ended" }) => unknown) | null = null
  private state: "new" | "planned" | "playing" | "done" = "new"
  private from = 0
  private to = Infinity

  constructor(context: RenderClock) {
    super(context, { inputs: 0 })
  }

  start(when = 0): void {
    if (this.state !== "new") throw new DOMException("Die Quelle läuft schon", "InvalidStateError")
    this.from = Math.max(checked(when), this.context.currentTime)
    this.state = "planned"
  }

  /** Geht auch mehrmals, das letzte gilt. */
  stop(when = 0): void {
    if (this.state === "new") throw new DOMException("Die Quelle läuft noch nicht", "InvalidStateError")
    this.to = checked(when)
  }

  /** Was im jetzigen Block klingt, `null`: nichts. Genau einmal je Block aufrufen. */
  protected span(): Span | null {
    if (this.state === "new" || this.state === "done") return null
    const { currentFrame, sampleRate } = this.context
    const start = Math.ceil(framesAt(this.from, sampleRate)), stop = Math.ceil(framesAt(this.to, sampleRate)) - currentFrame
    const late = this.state === "planned" ? start - this.from * sampleRate : 0
    if (start < currentFrame + BLOCK) this.state = "playing"
    if (stop <= BLOCK) this.finish()
    if (stop <= 0 || start >= currentFrame + BLOCK) return null
    const first = Math.max(0, start - currentFrame), end = Math.min(BLOCK, stop)
    return first < end ? { first, end, late } : null
  }

  protected finish(): void {
    if (this.state === "done") return
    this.state = "done"
    setTimeout(() => this.onended?.({ type: "ended" }))
  }
}

export function checked(time: number): number {
  if (!(time >= 0)) throw new RangeError("Die Zeit muss mindestens 0 sein")
  return time
}
