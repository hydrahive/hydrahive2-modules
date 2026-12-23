// Leitung zu den Ausgängen: rechnet Uhrzeiten um und merkt sich je Gerät, bis wann schon etwas gesendet ist.
import { clearOutput, sendTo } from "./access"
import { PageClock } from "./clock"

/** Abstand, damit ein Ende sicher hinter dem Letzten liegt */
const GAP_MS = 1

export class Wire {
  readonly clock: PageClock
  /** Spätester Zeitstempel je Gerät (ms) */
  private readonly last = new Map<string, number>()

  constructor(ctx: AudioContext) {
    this.clock = new PageClock(ctx)
  }

  /** `time`: Uhr des AudioContext in Sekunden */
  at(deviceId: string, bytes: readonly number[], time: number): void {
    this.send(deviceId, bytes, this.clock.stamp(time))
  }

  /** Sobald es geht, hinter allem schon Gesendeten, spätestens zur Uhrzeit `latest`. */
  soon(deviceId: string, bytes: readonly number[], latest = Infinity): void {
    this.send(deviceId, bytes, Math.min(this.after(deviceId), latest === Infinity ? latest : this.clock.stamp(latest)))
  }

  /** Ohne Rücksicht auf schon Gesendetes */
  now(deviceId: string, bytes: readonly number[]): void {
    this.send(deviceId, bytes, performance.now())
  }

  /** Nimmt Vorausgeplantes zurück, wo der Browser es kann. */
  clear(deviceId: string): boolean {
    const done = clearOutput(deviceId)
    if (done) this.last.delete(deviceId)
    return done
  }

  /** Uhrzeit des AudioContext, ab der kein Gerät mehr etwas vor sich hat */
  free(): number {
    const last = Math.max(0, ...this.last.values())
    return last === 0 ? 0 : (last + GAP_MS - this.clock.stamp(0)) / 1000
  }

  private after(deviceId: string): number {
    return Math.max(performance.now(), (this.last.get(deviceId) ?? 0) + GAP_MS)
  }

  private send(deviceId: string, bytes: readonly number[], stamp: number): void {
    if (bytes.length === 0) return
    this.last.set(deviceId, Math.max(stamp, this.last.get(deviceId) ?? 0))
    sendTo(deviceId, bytes, stamp)
  }
}
