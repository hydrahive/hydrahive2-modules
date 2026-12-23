// Eine Spur im Ablaufplaner: weiß, was als Nächstes zu senden ist und welche Tasten gerade gedrückt sind.
import { firstAt, stateAt } from "../core/chase"
import type { FlatEvent, TrackEvents } from "../core/flatten"
import type { TempoClock } from "../core/time"
import type { MidiEvent } from "../types"
import { convert, secondIn, type Timeline } from "./timeline"
import type { StudioEngine } from "./types"

const PEDALS = [64, 66]
/** Gleicht Rundung beim Verrechnen des Versatzes aus, damit die Note genau an der Startstelle nicht fehlt */
const ROUNDING_S = 1e-6

export interface LaneInput extends TrackEvents {
  /** Versatz der Spur in Sekunden. Extra statt in den Zeiten, damit er am Loop-Punkt keine Note verschluckt. */
  delay?: number
}

export interface Output {
  engine: StudioEngine
  /** Vor jedem Ereignis, mit seiner Uhrzeit */
  sending(time: number): void
  samples?: SampleOutput
}

/** Was der Spieler der eigenen Samples von einer Spur wissen muss */
export interface SampleOutput {
  /** `pitch` wie im Pattern */
  hit(trackId: string, pitch: number, velocity: number, time: number): void
  event(trackId: string, event: MidiEvent, time: number): void
  /** Regler auf Grundstellung */
  reset(trackId: string, time: number): void
  /** Die Spur ist am Loop-Punkt zurückgesprungen. */
  wrapped(trackId: string, time: number): void
  /** Die Spur spielt nicht mehr mit: gelöscht oder eingefroren. */
  removed(trackId: string, time: number): void
}

export class Lane {
  readonly trackId: string
  events: readonly FlatEvent[]
  delay: number
  /** Bis hierhin ist geplant: Uhrzeit ohne Versatz */
  until: number
  entered = false
  private readonly out: Output
  private next = 0
  /** Späteste gesendete Uhrzeit. Nichts darf davor landen, sonst käme ein Noten-Ende vor seinem Anfang. */
  private sent = 0
  /** Angeschlagen, Ende noch nicht gesendet */
  private readonly active = new Set<number>()

  /** `squeeze`: Vor dem Songanfang gibt es nichts, ein negativer Versatz staucht dort die ersten Noten. */
  constructor(out: Output, { trackId, events, delay = 0 }: LaneInput, start: number, squeeze: boolean) {
    this.out = out
    this.trackId = trackId
    this.events = events
    this.delay = delay
    this.until = squeeze && delay < 0 ? start : start - delay
  }

  /** Sendet alles bis `limit`. Nichts erklingt vor `earliest`. */
  plan(line: Timeline, clock: TempoClock, limit: number, earliest: number): void {
    while (this.until < limit) {
      const span = line.spanAt(this.until)
      const second = convert(secondIn(span, this.until), span.clock, clock)
      if (!this.entered) this.enter(second, earliest)
      else if (span.jump && span.at === this.until) this.wrap(convert(span.second, span.clock, clock))
      const stop = Math.min(limit, span.until)
      for (; this.next < this.events.length; this.next++) {
        const e = this.events[this.next]
        const time = span.at + (convert(e.time, clock, span.clock) - span.second)
        if (time >= stop) break
        // Ganz vor dem Songanfang: Anfang und Ende lägen aufeinander
        if (e.type === "on" && time + this.delay < earliest && this.endOf(e.pitch) - e.time <= earliest - time - this.delay) continue
        if (e.type === "hit" && time + this.delay < earliest && time + this.delay + e.end - e.time <= earliest) continue
        this.send(e, time + this.delay)
      }
      this.until = stop
    }
  }

  /** Neuer Stand im Lauf. Was darin nicht mehr klingt, endet. Der Rest bekommt sein Ende aus dem neuen Stand. */
  replace({ events, delay = 0 }: LaneInput, horizon: number, timingChanged: boolean, secondAt: (time: number) => number): void {
    const before = this.events
    const same = before === events && this.delay === delay && !timingChanged
    this.events = events
    if (this.delay !== delay) {
      this.delay = delay
      this.until = Math.max(this.until, horizon - delay)
    }
    if (same || !this.entered) return
    const state = stateAt(before, before[this.next]?.time ?? Infinity)
    const second = secondAt(this.until)
    this.next = firstAt(events, second)
    const sounding = new Set<number>()
    for (const e of events.slice(0, this.next)) {
      if (e.type === "on") sounding.add(e.pitch)
      else if (e.type === "off") sounding.delete(e.pitch)
    }
    this.release((pitch) => !sounding.has(pitch))
    this.restateIfChanged(state, stateAt(events, second))
  }

  finish(time: number): void {
    this.until = time - this.delay
    this.release(() => true)
    for (const cc of PEDALS) this.out.engine.event(this.trackId, [0, "cc", cc, 0], Math.max(time, this.sent))
  }

  /** Einstieg: Grundstellung, dann der Reglerstand dieser Stelle. Laufende Noten werden nicht nachgeholt. */
  private enter(second: number, earliest: number): void {
    this.entered = true
    this.sent = earliest
    this.next = firstAt(this.events, second - ROUNDING_S)
    this.restate(stateAt(this.events, second - ROUNDING_S))
  }

  /** Loop-Punkt: klingende Noten enden, die Regler stehen wieder wie am Loop-Anfang. */
  private wrap(second: number): void {
    const before = stateAt(this.events, this.events[this.next]?.time ?? Infinity)
    this.release(() => true)
    this.out.samples?.wrapped(this.trackId, this.until + this.delay)
    this.next = firstAt(this.events, second)
    this.restateIfChanged(before, stateAt(this.events, second))
  }

  private endOf(pitch: number): number {
    for (let i = this.next + 1; i < this.events.length; i++) {
      const e = this.events[i]
      if (e.type === "off" && e.pitch === pitch) return e.time
    }
    return Infinity
  }

  private release(which: (pitch: number) => boolean): void {
    for (const pitch of [...this.active]) {
      if (which(pitch)) this.send({ time: 0, type: "off", pitch }, this.until + this.delay)
    }
  }

  private restateIfChanged(before: MidiEvent[], after: MidiEvent[]): void {
    // Bank, Programm und Parameter stehen für jede Runde eines Patterns einmal darin. Es zählt jeweils das letzte Mal.
    const values = (state: MidiEvent[]) => [...new Set(state.map(([, ...rest]) => rest.join()).reverse())].join(" ")
    // Unnötiges Zurücksetzen würde ein gehaltenes Pedal lösen
    if (values(before) !== values(after)) this.restate(after)
  }

  private restate(state: MidiEvent[]): void {
    const time = this.stamp(this.until + this.delay)
    this.out.engine.resetTrack(this.trackId, time)
    this.out.samples?.reset(this.trackId, time)
    for (const event of state) this.send({ time: 0, type: "event", event }, time)
  }

  private stamp(wanted: number): number {
    this.sent = Math.max(wanted, this.sent)
    this.out.sending(this.sent)
    return this.sent
  }

  private send(e: FlatEvent, wanted: number): void {
    // Ende einer Note, die vor dem Einstieg begann
    if (e.type === "off" && !this.active.delete(e.pitch)) return
    const time = this.stamp(wanted)
    const { engine } = this.out
    if (e.type === "on") {
      this.active.add(e.pitch)
      engine.noteOn(this.trackId, e.pitch, e.velocity, time)
    } else if (e.type === "hit") this.out.samples?.hit(this.trackId, e.pitch, e.velocity, time)
    else if (e.type === "off") engine.noteOff(this.trackId, e.pitch, time)
    else {
      engine.event(this.trackId, e.event, time)
      this.out.samples?.event(this.trackId, e.event, time)
    }
  }
}
