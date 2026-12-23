// MIDI-Clock: 24 Schläge je Viertel nach der Tempokarte, dazu Start, Weiter, Stopp und Song-Position. Geplant wird wie
// beim Klick. Die Song-Position kennt nur Sechzehntel: Mitten darin setzt das Gerät erst beim nächsten ein.
import { PPQ } from "../../core/time"
import { secondIn, type Timeline } from "../../engine/timeline"
import type { MidiDevice } from "./access"
import { CLOCK, CONTINUE, songPosition, START, STOP } from "./bytes"
import { hasClock } from "./sinks"
import type { Wire } from "./wire"

const PULSE = PPQ / 24
const PULSES_PER_SIXTEENTH = 6
/** Start und Weiter kommen kurz vor dem Schlag, ab dem sie gelten. */
const BEFORE_S = 0.002
/** Rundung beim Rückrechnen aus Sekunden, in Schlägen */
const TOLERANCE = 1e-5

/** `waiting`: noch nicht gestartet, `jumped`: nach einem Loop-Sprung angehalten */
type Follow = "waiting" | "jumped" | "running"

export class ClockOut {
  private readonly wire: Wire
  private readonly devices = new Map<string, Follow>()
  /** Bis zu dieser Uhrzeit ist geplant */
  private done = Infinity

  constructor(wire: Wire) {
    this.wire = wire
  }

  /** Geräte, die gerade Schläge bekommen */
  running(): string[] {
    return this.done === Infinity ? [] : [...this.devices.keys()]
  }

  sync(outputs: readonly MidiDevice[]): void {
    const wanted = new Set(outputs.filter((d) => !d.busy && hasClock(d)).map((d) => d.id))
    for (const [id, follow] of [...this.devices]) {
      if (wanted.has(id)) continue
      if (follow === "running") this.wire.soon(id, [STOP])
      this.devices.delete(id)
    }
    for (const id of wanted) if (!this.devices.has(id)) this.devices.set(id, "waiting")
  }

  begin(at: number): void {
    this.done = at
  }

  plan(line: Timeline, limit: number): void {
    while (this.done < limit) {
      const span = line.spanAt(this.done)
      const until = Math.min(span.until, limit)
      if (span.jump && span.at === this.done) this.jump(span.at)
      const pulse = (time: number) => Math.ceil(span.clock.toTicks(secondIn(span, time)) / PULSE - TOLERANCE)
      if (this.devices.size > 0) {
        for (let n = pulse(this.done), end = pulse(until); n < end; n++) {
          this.pulse(n, span.at + span.clock.toSeconds(n * PULSE) - span.second)
        }
      }
      this.done = until
    }
  }

  stop(): void {
    this.done = Infinity
    for (const [id, follow] of this.devices) {
      if (follow === "running") this.wire.soon(id, [STOP])
      this.devices.set(id, "waiting")
    }
  }

  private pulse(n: number, time: number): void {
    for (const [id, follow] of this.devices) {
      if (follow !== "running" && n % PULSES_PER_SIXTEENTH === 0) {
        const start = n === 0 && follow === "waiting"
        this.wire.at(id, start ? [START] : [...songPosition(n / PULSES_PER_SIXTEENTH), CONTINUE], time - BEFORE_S)
        this.devices.set(id, "running")
      }
      this.wire.at(id, [CLOCK], time)
    }
  }

  /** Während sie laufen, überhören viele Geräte die Song-Position: Deshalb erst Stopp, dann Position und Weiter. */
  private jump(at: number): void {
    for (const [id, follow] of this.devices) {
      if (follow !== "running") continue
      this.wire.at(id, [STOP], at - BEFORE_S)
      this.devices.set(id, "jumped")
    }
  }
}
