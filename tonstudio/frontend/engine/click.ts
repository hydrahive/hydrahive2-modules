// Klick: kurze Töne aus Oszillatoren auf den Zählzeiten des Songs, dazu das Vorzählen vor dem Start. Er hängt direkt am
// Ausgang des Kontexts statt an der Summe des Motors, und das Offline-Rendern kennt ihn nicht: Er kommt nie in den Mix.
import { beatsBetween, type Beat } from "../core/meter"
import type { SignaturePoint } from "../types"
import { dbToGain } from "./strip"
import { secondIn, type Timeline } from "./timeline"

export interface ClickSettings {
  on: boolean
  /** Gilt auch fürs Vorzählen, ab -60 dB stumm */
  gainDb: number
  /** Gilt ab dem nächsten Start, auch bei ausgeschaltetem Klick */
  countInBars: 0 | 1 | 2
}

const SOUND = { accent: { frequency: 2000, peak: 0.25 }, normal: { frequency: 1200, peak: 0.125 } }
const LENGTH_S = 0.04
const RAMP_S = 0.005

interface Voice {
  osc: OscillatorNode
  envelope: GainNode
  at: number
  /** Gehört zum Vorzählen */
  count: boolean
}

export class Click {
  settings: Readonly<ClickSettings> = { on: false, gainDb: 0, countInBars: 0 }
  /** Taktkarte des Songs. Im Lauf gilt eine neue ab dem nächsten Planen. */
  map: readonly SignaturePoint[] = []
  private readonly ctx: BaseAudioContext
  private readonly target: AudioNode
  /** Entsteht erst mit dem ersten Klick */
  private output: GainNode | null = null
  private readonly voices = new Set<Voice>()
  private startAt = Infinity
  /** Bis zu dieser Uhrzeit ist geplant */
  private done = Infinity

  constructor(ctx: BaseAudioContext, target: AudioNode) {
    this.ctx = ctx
    this.target = target
  }

  /** Wirkt sofort, auch auf schon geplante Klicks. `line`: Zeitachse, falls gerade etwas läuft. */
  set(settings: ClickSettings, line: Timeline | null): void {
    const before = this.settings
    this.settings = { ...settings }
    const now = this.ctx.currentTime
    this.output?.gain.setTargetAtTime(dbToGain(settings.gainDb), now, RAMP_S)
    if (settings.on === before.on) return
    if (!settings.on) this.cancel(false)
    else if (line && this.done !== Infinity) {
      const limit = this.done
      this.done = Math.max(this.startAt, Math.min(limit, now + RAMP_S))
      this.plan(line, limit)
    }
  }

  /** Neuer Start oder Sprung: Der Song erklingt ab `at`. Ein laufendes Vorzählen bleibt. */
  begin(at: number): void {
    this.cancel(false)
    this.startAt = this.done = at
  }

  /** Vorzählen bis zur Uhrzeit `at`, zu der Tick `tick` erklingt. `rate`: Sekunden je Tick. */
  countIn(beats: readonly Beat[], tick: number, at: number, rate: number): void {
    for (const b of beats) this.sound(at - (tick - b.tick) * rate, b.accent, true)
  }

  /** Klicks bis vor die Uhrzeit `limit` */
  plan(line: Timeline, limit: number): void {
    while (this.done < limit) {
      const span = line.spanAt(this.done)
      const until = Math.min(span.until, limit)
      if (this.settings.on) {
        const tick = (time: number) => span.clock.toTicks(secondIn(span, time))
        for (const b of beatsBetween(this.map, tick(this.done), tick(until))) {
          this.sound(span.at + span.clock.toSeconds(b.tick) - span.second, b.accent, false)
        }
      }
      this.done = until
    }
  }

  /** Stopp: Was noch nicht klingt, kommt nicht mehr. */
  stop(): void {
    this.cancel(true)
    this.startAt = this.done = Infinity
  }

  dispose(): void {
    this.stop()
    this.output?.disconnect()
    this.output = null
  }

  private cancel(count: boolean): void {
    const now = this.ctx.currentTime
    for (const v of [...this.voices]) {
      if (v.at <= now || (v.count && !count)) continue
      v.osc.stop()
      v.envelope.disconnect()
      this.voices.delete(v)
    }
  }

  private sound(at: number, accent: boolean, count: boolean): void {
    // Verspätet wäre er falsch: Dann lieber keiner
    if (at < this.ctx.currentTime) return
    if (!this.output) {
      this.output = new GainNode(this.ctx, { gain: dbToGain(this.settings.gainDb) })
      this.output.connect(this.target)
    }
    const { frequency, peak } = accent ? SOUND.accent : SOUND.normal
    const osc = new OscillatorNode(this.ctx, { frequency })
    const envelope = new GainNode(this.ctx, { gain: 0 })
    envelope.gain.setValueAtTime(peak, at)
    envelope.gain.exponentialRampToValueAtTime(peak / 1000, at + LENGTH_S)
    osc.connect(envelope).connect(this.output)
    osc.start(at)
    osc.stop(at + LENGTH_S)
    const voice: Voice = { osc, envelope, at, count }
    this.voices.add(voice)
    osc.onended = () => {
      envelope.disconnect()
      this.voices.delete(voice)
    }
  }
}
