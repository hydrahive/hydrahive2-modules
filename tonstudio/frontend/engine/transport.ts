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
  private songId: string | null = null
  /** Spuren, die der Motor schon kennt. Neue spielen erst mit, wenn ihr Klang geladen ist. */
  private live = new Set<string>()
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

  /**
   * Auch im Lauf: Stumm, Solo und Lautstärke wirken sofort, Noten und Tempo nach der Vorausschau. Ein anderer Song
   * (andere `id`) beendet die Wiedergabe, die Position geht auf 0 und der Loop des alten Songs entfällt.
   */
  setSong(song: Song): void {
    if (this.songId !== null && this.songId !== song.id) {
      this.stop()
      this.restTick = 0
      this.loop = null
      this.live.clear()
    }
    this.songId = song.id
    const before = this.events
    const events = this.events = this.cache.read(song)
    const ids = new Set(events.tracks.map((t) => t.trackId))
    for (const id of this.live) if (!ids.has(id)) this.live.delete(id)
    const ready: Promise<void> = this.engine.setTracks(songTracks(song), events.tracks).then(
      (switched) => this.settled(ready, ids, switched),
      (error: unknown) => {
        this.settled(ready, ids, true)
        if (ready === this.ready) this.emit({ type: "error", error })
      })
    this.ready = ready
    this.scheduler.update(this.arrangement(events), before?.clock !== events.clock)
  }

  /** Der Motor hat einen Stand übernommen. Neue Spuren setzen nur beim jüngsten ein, die Regler stimmen immer. */
  private settled(ready: Promise<void>, ids: Set<string>, switched: boolean): void {
    if (switched) this.scheduler.resync()
    if (ready !== this.ready) return
    const fresh = ids.size > this.live.size
    this.live = ids
    if (fresh) this.scheduler.update(this.arrangement(this.events!), false)
  }

  /** Ohne Angabe ab der letzten Position, am Songende wieder von vorn. Wartet, bis die Klänge geladen sind. */
  async play(fromTick?: number): Promise<void> {
    const run = ++this.run
    // Kommt beim Warten ein neuer Stand, zählt der
    for (let seen: Promise<void> | null = null; seen !== this.ready;) await (seen = this.ready)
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
    return { tracks: tracks.filter((t) => this.live.has(t.trackId)), clock, loop: this.loop, end: clock.toSeconds(endTick) }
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
