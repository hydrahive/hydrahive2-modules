// Transport: Start, Stopp, Springen und Loop für die Oberfläche. Rechnet in Ticks, die Position kommt aus der Audio-Uhr.
import type { Song } from "../types"
import { Scheduler } from "./scheduler"
import { SongEventCache, type SongEvents } from "./songEvents"
import { songTracks } from "./songTracks"
import type { Loop } from "./timeline"
import type { StudioEngine } from "./types"

export type TransportState = "stopped" | "counting" | "playing"
export type TransportEvent =
  | { type: "state"; state: TransportState }
  /** Der Song ist von selbst zu Ende gegangen. Kommt nach dem Wechsel auf „stopped“. */
  | { type: "end" }
  /** Zum Beispiel eine fehlende Klangbank (`EngineError`). Die Wiedergabe geht mit Ersatzklang weiter. */
  | { type: "error"; error: unknown }

export class Transport {
  private readonly ctx: BaseAudioContext
  private readonly engine: StudioEngine
  private readonly scheduler: Scheduler
  private readonly cache = new SongEventCache()
  private readonly listeners = new Set<(e: TransportEvent) => void>()
  private events: SongEvents | null = null
  private loop: Loop | null = null
  /** Position, solange nichts läuft */
  private restTick = 0
  private known: TransportState = "stopped"
  /** Spuren und Klangbänke des zuletzt gesetzten Songs sind im Motor */
  private ready: Promise<void> = Promise.resolve()
  /** Zählt Start und Stopp, damit ein Stopp auch einen Start abbricht, der noch auf Klänge wartet */
  private run = 0

  constructor(ctx: BaseAudioContext, engine: StudioEngine) {
    this.ctx = ctx
    this.engine = engine
    this.scheduler = new Scheduler(ctx, engine, { ended: () => this.ended() })
  }

  /** Wirkt ab dem nächsten Start. */
  setSong(song: Song): void {
    this.events = this.cache.read(song)
    this.ready = this.engine.setTracks(songTracks(song), this.events.tracks).catch((error: unknown) => this.emit({ type: "error", error }))
  }

  /** Ohne Angabe ab der letzten Position, am Songende wieder von vorn. Wartet, bis die Klänge geladen sind. */
  async play(fromTick?: number): Promise<void> {
    const run = ++this.run
    await this.ready
    if (run !== this.run || !this.events) return
    const from = fromTick ?? this.position()
    this.begin(fromTick === undefined && from >= this.events.endTick ? 0 : Math.max(0, from))
  }

  /** Sofort still, die Position bleibt stehen. */
  stop(): void {
    this.run++
    this.restTick = this.position()
    this.scheduler.stop()
    this.notify()
  }

  /** Im Lauf geht es an der neuen Stelle weiter, sobald die Vorausschau vorbei ist. */
  seek(tick: number): void {
    this.restTick = Math.max(0, tick)
    if (this.scheduler.timeline) this.begin(this.restTick)
  }

  /** Im Lauf gilt der neue Loop nach der Vorausschau. Steht die Position schon dahinter, läuft der Song weiter. */
  setLoop(loop: Loop | null): void {
    this.loop = loop && { ...loop }
    if (this.events) this.scheduler.update(this.arrangement(this.events), true)
  }

  /** Tick mit Nachkommastellen */
  position(): number {
    return this.scheduler.timeline?.tickAt(this.ctx.currentTime) ?? this.restTick
  }

  state(): TransportState {
    return this.scheduler.timeline ? "playing" : "stopped"
  }

  /** Stoppt und schaltet alle Noten aus, auch von Hand gespielte. */
  panic(): void {
    this.stop()
    this.engine.panic()
  }

  /** Gibt die Abmeldung zurück. */
  subscribe(listener: (e: TransportEvent) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Messwerte des Ablaufplaners seit dem Anlegen */
  get stats(): Readonly<Scheduler["stats"]> {
    return this.scheduler.stats
  }

  /** Stoppt und gibt den Zeitgeber frei. Der Motor gehört dem, der ihn angelegt hat. */
  dispose(): void {
    this.stop()
    this.scheduler.dispose()
    this.listeners.clear()
  }

  private begin(tick: number): void {
    const events = this.events!
    this.scheduler.play(this.arrangement(events), events.clock.toSeconds(tick))
    this.notify()
  }

  private arrangement({ tracks, clock, endTick }: SongEvents) {
    return { tracks, clock, loop: this.loop, end: clock.toSeconds(endTick) }
  }

  private ended(): void {
    this.restTick = this.events?.endTick ?? 0
    this.notify()
    this.emit({ type: "end" })
  }

  private notify(): void {
    const state = this.state()
    if (state === this.known) return
    this.known = state
    this.emit({ type: "state", state })
  }

  private emit(e: TransportEvent): void {
    for (const listener of [...this.listeners]) listener(e)
  }
}
