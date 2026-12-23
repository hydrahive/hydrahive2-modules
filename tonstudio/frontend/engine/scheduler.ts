// Spielt die Ereignislisten aus `flattenSong` auf der Uhr des AudioContext. Ein Zeitgeber plant immer nur ein kurzes
// Stück voraus, denn geplante Noten kann die Bibliothek nicht zurücknehmen. Änderungen wirken deshalb hinter diesem Stück.
import { stateAt } from "../core/chase"
import type { TrackEvents } from "../core/flatten"
import { tempoClock, type TempoClock } from "../core/time"
import { Lane, type LaneInput, type Output, type SampleOutput } from "./lane"
import { workerTicker, type Ticker } from "./ticker"
import { convert, secondIn, Timeline, type Loop } from "./timeline"
import type { StudioEngine } from "./types"

export const LOOKAHEAD_S = 0.15
/** Vorlauf beim Start, damit auch die ersten Noten geplant und nicht verspätet ankommen */
const LEAD_S = 0.1
/** So weit im Voraus gehen Reglerstände hinaus, die im Lauf neu gesendet werden */
const RESYNC_S = 0.02

export interface Arrangement {
  tracks: readonly LaneInput[]
  /** Tempokarte, nach der die Zeiten der Ereignisse berechnet sind */
  clock: TempoClock
  loop: Loop | null
  /** Songende in Sekunden. Ohne Angabe läuft die Wiedergabe bis `stop`. */
  end?: number
}

export interface SchedulerHooks {
  /** Nach jedem Planen. `limit` ist die Uhrzeit, bis zu der geplant ist, höchstens das Songende. */
  planned?(line: Timeline, limit: number): void
  ended?(): void
  samples?: SampleOutput
}

export class Scheduler {
  /** Gesendete Ereignisse, verspätete darunter und der kleinste Vorsprung vor der Uhr in Sekunden */
  readonly stats = { sent: 0, late: 0, minAhead: Infinity }
  private readonly ctx: BaseAudioContext
  private readonly engine: StudioEngine
  private readonly hooks: SchedulerHooks
  private readonly ticker: Ticker
  private readonly out: Output
  private lanes: Lane[] = []
  private clock: TempoClock = tempoClock([])
  private end = Infinity
  private line: Timeline | null = null
  private startAt = 0
  /** Bis hierhin haben alle Spuren ohne Versatz geplant. Änderungen wirken ab hier. */
  horizon = 0
  /** Spätester Zeitpunkt, für den schon etwas gesendet ist */
  private plannedUntil = 0

  constructor(ctx: BaseAudioContext, engine: StudioEngine, hooks: SchedulerHooks = {}, ticker: Ticker = workerTicker()) {
    this.ctx = ctx
    this.engine = engine
    this.hooks = hooks
    this.ticker = ticker
    this.out = { engine, sending: (time) => this.sending(time), samples: hooks.samples }
  }

  /** Läuft gerade etwas, dann die Zeitachse dazu. */
  get timeline(): Timeline | null {
    return this.line
  }

  /**
   * Spielt ab einer Stelle im Song. Gibt zurück, wann sie erklingt (Uhr des Kontexts). Läuft schon etwas, stoppt es.
   * `countIn`: Sekunden Vorlauf fürs Vorzählen, `notBefore`: früheste Uhrzeit.
   */
  play(song: readonly TrackEvents[] | Arrangement, fromSecond = 0, countIn = 0, notBefore = 0): number {
    this.stop()
    const { tracks, clock, loop, end }: Arrangement =
      "tracks" in song ? song : { tracks: song, clock: this.clock, loop: null }
    const start = Math.max(this.ctx.currentTime + LEAD_S, this.plannedUntil + 0.01, notBefore) + countIn
    this.clock = clock
    this.end = end ?? Infinity
    this.line = new Timeline(start, fromSecond, clock, loop)
    this.startAt = this.horizon = start
    this.lanes = tracks.map((t) => new Lane(this.out, t, start, fromSecond === 0))
    this.ticker.start(() => this.plan())
    this.plan()
    return start
  }

  /** Sofort still. */
  stop(): void {
    if (!this.line) return
    this.halt()
    this.engine.panic()
    // Schon geplante Regler und Instrumentwechsel wirken noch: erst danach gilt wieder die Einstellung der Spur
    for (const { trackId } of this.lanes) this.engine.resetTrack(trackId, this.plannedUntil)
    this.lanes = []
  }

  /** Tauscht im Lauf Noten, Tempo und Loop. Schon Geplantes bleibt, danach geht es an derselben Songstelle weiter. */
  update({ tracks, clock, loop, end }: Arrangement, timingChanged: boolean): void {
    if (!this.line) return
    if (timingChanged) this.line.change(this.horizon, clock, loop)
    this.clock = clock
    this.end = end ?? Infinity
    const old = new Map(this.lanes.map((l) => [l.trackId, l]))
    this.lanes = tracks.map((t) => {
      const lane = old.get(t.trackId)
      if (!lane) return new Lane(this.out, t, Math.max(this.horizon, this.startAt), false)
      lane.replace(t, this.horizon, timingChanged, (time) => this.secondAt(time))
      old.delete(t.trackId)
      return lane
    })
    // Gelöschte Spuren: Kommt dieselbe gleich zurück (Rückgängig), darf keine alte Note weiterklingen
    for (const lane of old.values()) {
      const time = Math.max(this.horizon, this.startAt)
      lane.finish(time)
      this.hooks.samples?.removed(lane.trackId, time + lane.delay)
    }
    this.plan()
  }

  /** Sendet den Reglerstand der laufenden Stelle neu, nachdem eine Klangbank ihn zurückgesetzt hat. */
  resync(): void {
    const time = this.ctx.currentTime + RESYNC_S
    if (!this.line || time < this.startAt) return
    for (const lane of this.lanes) {
      if (!lane.entered) continue
      const second = this.secondAt(Math.min(time - lane.delay, lane.until))
      for (const e of stateAt(lane.events, second)) this.engine.event(lane.trackId, e, time)
    }
  }

  dispose(): void {
    this.stop()
    this.ticker.dispose()
  }

  private halt(): void {
    this.ticker.stop()
    this.line = null
  }

  private secondAt(time: number): number {
    const span = this.line!.spanAt(time)
    return convert(secondIn(span, time), span.clock, this.clock)
  }

  private plan(): void {
    const line = this.line
    if (!line) return
    const now = this.ctx.currentTime
    const limit = now + LOOKAHEAD_S
    for (const lane of this.lanes) lane.plan(line, this.clock, limit - lane.delay, this.startAt)
    this.horizon = Math.max(this.horizon, limit)
    const end = line.reaches(this.end)
    this.hooks.planned?.(line, Math.min(limit, end))
    // Verzögerte Spuren (höchstens 1 s) brauchen auch zurückliegende Abschnitte
    line.prune(now - 2)
    if (now >= end + Math.max(0, ...this.lanes.map((l) => l.delay))) this.finish(now)
  }

  private sending(time: number): void {
    const ahead = time - this.ctx.currentTime
    this.stats.sent++
    if (ahead < 0) this.stats.late++
    this.stats.minAhead = Math.min(this.stats.minAhead, ahead)
    this.plannedUntil = Math.max(this.plannedUntil, time)
  }

  /** Songende: Die letzten Töne klingen aus, nur Pedale werden gelöst. Regler setzt erst der nächste Start zurück. */
  private finish(now: number): void {
    for (const lane of this.lanes) lane.finish(now + RESYNC_S)
    this.halt()
    this.lanes = []
    this.hooks.ended?.()
  }
}
