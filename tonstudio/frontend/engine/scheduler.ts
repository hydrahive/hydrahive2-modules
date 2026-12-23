// Spielt die Ereignislisten aus `flattenSong` auf der Uhr des AudioContext. Ein Zeitgeber plant immer nur ein kurzes
// Stück voraus, denn geplante Noten kann die Bibliothek nicht zurücknehmen. Loop und Bearbeiten im Lauf: Paket B.
import { eventsFrom } from "../core/chase"
import type { FlatEvent, TrackEvents } from "../core/flatten"
import type { StudioEngine } from "./types"

const LOOKAHEAD_S = 0.15
const INTERVAL_MS = 25
/** Vorlauf beim Start, damit auch die ersten Noten geplant und nicht verspätet ankommen */
const LEAD_S = 0.1

interface Lane {
  trackId: string
  events: FlatEvent[]
  next: number
}

export class Scheduler {
  private readonly ctx: BaseAudioContext
  private readonly engine: StudioEngine
  private lanes: Lane[] = []
  private timer: ReturnType<typeof setInterval> | undefined
  /** Uhrzeit des Kontexts beim Songanfang */
  private origin = 0
  private start = 0
  /** Spätester Zeitpunkt, für den schon etwas geplant ist */
  private plannedUntil = 0

  constructor(ctx: BaseAudioContext, engine: StudioEngine) {
    this.ctx = ctx
    this.engine = engine
  }

  /** Spielt ab einer Stelle im Song. Gibt zurück, wann sie erklingt (Uhr des Kontexts). Läuft schon etwas, stoppt es. */
  play(tracks: readonly TrackEvents[], fromSecond = 0): number {
    this.stop()
    const start = Math.max(this.ctx.currentTime + LEAD_S, this.plannedUntil + 0.01)
    this.origin = start - fromSecond
    this.start = start
    this.plannedUntil = start
    this.lanes = tracks.map((t) => ({ trackId: t.trackId, events: eventsFrom(t, fromSecond), next: 0 }))
    for (const { trackId } of this.lanes) this.engine.resetTrack(trackId, start)
    this.timer = setInterval(() => this.plan(), INTERVAL_MS)
    this.plan()
    return start
  }

  /** Sofort still. */
  stop(): void {
    if (this.timer === undefined) return
    clearInterval(this.timer)
    this.timer = undefined
    this.engine.panic()
    // Schon geplante Regler und Instrumentwechsel wirken noch: erst danach gilt wieder die Einstellung der Spur
    for (const { trackId } of this.lanes) this.engine.resetTrack(trackId, this.plannedUntil)
    this.lanes = []
  }

  private plan(): void {
    const until = this.ctx.currentTime + LOOKAHEAD_S
    for (const lane of this.lanes) {
      while (lane.next < lane.events.length) {
        const e = lane.events[lane.next]
        // Nie vor dem Start, auch nicht durch Rundung: Sonst käme die Grundstellung nach dem Reglerstand
        const time = Math.max(this.origin + e.time, this.start)
        if (time > until) break
        this.send(lane.trackId, e, time)
        this.plannedUntil = Math.max(this.plannedUntil, time)
        lane.next++
      }
    }
  }

  private send(trackId: string, e: FlatEvent, time: number): void {
    if (e.type === "on") this.engine.noteOn(trackId, e.pitch, e.velocity, time)
    else if (e.type === "off") this.engine.noteOff(trackId, e.pitch, time)
    else this.engine.event(trackId, e.event, time)
  }
}
