// Transport: Start, Stopp, Springen und Loop für die Oberfläche. Rechnet in Ticks, die Position kommt aus der Audio-Uhr.
import { countInBeats } from "../core/meter"
import { tempoIndex } from "../core/time"
import type { MidiEvent, Song } from "../types"
import { Automation } from "./automation"
import { mixOf } from "./buses"
import { Click, type ClickSettings } from "./click"
import { ClipTracks } from "./clipTracks"
import { isCurrent, type FrozenSound } from "./freeze"
import { FrozenPlayer } from "./frozenPlayer"
import { tapped, type MidiTap } from "./midiTap"
import { PadPlayer } from "./padPlayer"
import { keepPads, type SampleStore } from "./samples"
import { LOOKAHEAD_S, Scheduler } from "./scheduler"
import { quarterAt } from "./returns"
import { Sidechains } from "./sidechain"
import { SongEventCache, type SongEvents } from "./songEvents"
import { songTracks } from "./songTracks"
import type { Loop, Timeline } from "./timeline"
import type { StudioEngine } from "./types"

export type TransportState = "stopped" | "counting" | "playing"
export type TransportEvent =
  | { type: "state"; state: TransportState }
  /** Der Song ist von selbst zu Ende gegangen. Kommt nach dem Wechsel auf „stopped“. */
  | { type: "end" }
  /** Zum Beispiel eine fehlende Klangbank (`EngineError`). Die Wiedergabe geht mit Ersatzklang weiter. */
  | { type: "error"; error: unknown }

/** Länger als der Abstand zwischen zwei Durchgängen des Ablaufplaners, kürzer als seine Vorausschau */
const PACE_S = 0.08

export class Transport {
  private readonly ctx: BaseAudioContext
  private readonly engine: StudioEngine
  private readonly scheduler: Scheduler
  private readonly click: Click
  private readonly frozen: FrozenPlayer
  private readonly pads: PadPlayer
  /** Audiospuren: Kanalzüge und Spieler */
  private readonly audio: ClipTracks
  private readonly clips: FrozenPlayer
  private readonly sidechains: Sidechains
  private readonly automation: Automation
  private readonly samples: SampleStore | null
  private readonly tap: MidiTap | null
  /** Eigene Samples des zuletzt gesetzten Songs sind geladen oder gescheitert */
  private sampled: Promise<void> = Promise.resolve()
  private disposed = false
  /** Gerechnete Klänge eingefrorener Spuren. Es spielen nur die, die noch zum Song passen. */
  private sounds: readonly FrozenSound[] = []
  private song: Song | null = null
  private readonly cache = new SongEventCache()
  private readonly listeners = new Set<(e: TransportEvent) => void>()
  private events: SongEvents | null = null
  private songId: string | null = null
  /** Spuren, die der Motor schon kennt. Neue spielen erst mit, wenn ihr Klang geladen ist. */
  private live = new Set<string>()
  private loop: Loop | null = null
  /** Position, solange nichts läuft oder vorgezählt wird */
  private restTick = 0
  private known: TransportState = "stopped"
  /** Uhrzeit, zu der das Vorzählen endet und der Song beginnt */
  private countUntil = 0
  /** Spuren und Klangbänke des zuletzt gesetzten Songs sind im Motor */
  private ready: Promise<void> = Promise.resolve()
  /** Zählt Start und Stopp, damit ein Stopp auch einen Start abbricht, der noch auf Klänge wartet */
  private run = 0
  /** Die Wiedergabe endet nicht von selbst am Songende, etwa bei einer Aufnahme */
  private openEnd = false
  /** Nach jedem Planen, rund 40-mal je Sekunde, und bei jedem Ende mit `null`. Darin nichts am Transport ändern. */
  trace: ((line: Timeline | null) => void) | null = null

  /** `clickTo`: wohin der Klick geht. Nie die Summe des Motors, sonst landet er im Mix. Ohne `samples` klingt überall die Klangbank. `tap`: Abzweig für MIDI-Geräte. */
  constructor(ctx: BaseAudioContext, engine: StudioEngine, clickTo: AudioNode = ctx.destination, samples: SampleStore | null = null, tap: MidiTap | null = null) {
    this.ctx = ctx
    this.engine = engine
    this.click = new Click(ctx, clickTo)
    this.frozen = new FrozenPlayer(ctx, engine)
    this.audio = new ClipTracks(ctx, (group) => engine.bus(group), (name) => engine.send(name))
    this.clips = new FrozenPlayer(ctx, this.audio)
    this.sidechains = new Sidechains(ctx, { duck: (c) => (c.kind === "track" ? this.audio.duck(c.id) : null) ?? engine.duck(c), tap: (id) => this.audio.tap(id) })
    this.automation = new Automation(ctx, (owner) => (owner.kind === "track" ? this.audio.strip(owner.id) : null) ?? engine.strip(owner))
    this.samples = samples
    this.tap = tap
    this.pads = new PadPlayer(ctx, (id) => engine.input(id), (source) => samples?.get(source))
    this.scheduler = new Scheduler(ctx, tap ? tapped(engine, tap) : engine, {
      samples: this.pads,
      ended: () => this.ended(),
      planned: (line, limit) => {
        this.click.plan(line, limit)
        this.frozen.plan(line, limit)
        this.clips.plan(line, limit)
        this.sidechains.plan(line, limit)
        this.automation.plan(line, limit)
        this.tap?.plan(line, limit)
        this.pace()
        if (this.known === "counting" && this.ctx.currentTime >= this.countUntil) this.notify()
        this.trace?.(line)
      },
    })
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
    this.samples?.prune(song)
    this.apply(song)
    this.loadSamples()
  }

  /** Bis ein Sample da ist, klingt die Klangbank. Danach gilt derselbe Song noch einmal, mit Sample. Gedehnte Clips kommen zuletzt. */
  private loadSamples(): void {
    const { samples, song } = this
    if (!samples || !song || samples.settled(song)) return
    this.sampled = samples.load(song, () => { if (!this.disposed && this.song) this.apply(this.song) }).then((error) => {
      if (this.disposed || !this.song) return
      this.apply(this.song)
      if (error !== null && this.song.id === song.id) this.emit({ type: "error", error })
    })
  }

  private apply(song: Song): void {
    this.song = song
    const before = this.events
    const heard = this.samples ? this.samples.playable(song) : keepPads(song, () => false)
    const events = this.events = this.cache.read(heard)
    this.pads.setSong(heard)
    this.click.map = song.signature_map
    this.tap?.setSong(song)
    this.frozen.set(this.sounds.filter((s) => isCurrent(s, song)), this.scheduler.horizon)
    const ids = new Set(events.tracks.map((t) => t.trackId))
    for (const id of this.live) if (!ids.has(id)) this.live.delete(id)
    const ready: Promise<void> = this.engine.setTracks(songTracks(song), events.tracks.map((t) => (this.frozen.has(t.trackId) ? { ...t, events: [] } : t)), mixOf(song)).then(
      (switched) => this.settled(ready, ids, switched),
      (error: unknown) => {
        this.settled(ready, ids, true)
        if (ready === this.ready) this.emit({ type: "error", error })
      })
    this.ready = ready
    // Danach: Erst jetzt gibt es im Motor die Gruppen, an denen Audiospuren hängen.
    this.clips.set(this.audio.read(song, (source) => this.samples?.get(source), this.samples?.stretched(song)), this.scheduler.horizon)
    this.follow()
    this.scheduler.update(this.arrangement(events), before?.clock !== events.clock)
    this.pace()
  }

  /** Seitenketten und Automation, auch wenn Kanalzüge erst jetzt entstanden sind */
  private follow(): void {
    if (!this.song || !this.events) return
    this.sidechains.set(this.song, this.events, this.scheduler.timeline, this.scheduler.horizon)
    this.automation.set(this.song, this.scheduler.timeline)
  }

  /** Das Echo folgt dem Tempo. Ein Wechsel kommt etwas voraus beim Motor an und gilt dann genau an seiner Stelle. */
  private pace(): void {
    if (!this.song) return
    const map = this.song.tempo_map
    const line = this.scheduler.timeline
    if (!line) return this.engine.tempo(quarterAt(map, Math.floor(this.restTick + 1e-3)))
    const now = this.ctx.currentTime
    const ahead = now + PACE_S
    const tick = Math.floor(line.tickAt(ahead) + 1e-3)
    const span = line.spanAt(ahead)
    const changed = span.at + span.clock.toSeconds(map[tempoIndex(map, tick)]?.tick ?? 0) - span.second
    this.engine.tempo(quarterAt(map, tick), Math.min(ahead, Math.max(now, span.at, changed)))
  }

  /**
   * Klänge eingefrorener Spuren, auch im Lauf. Eine eingefrorene Spur ohne passenden Klang spielt der Synthesizer, bis er
   * da ist.
   */
  setFrozen(sounds: readonly FrozenSound[]): void {
    this.sounds = sounds
    const { song, events } = this
    if (!song || !events) return
    if (this.frozen.set(sounds.filter((s) => isCurrent(s, song)), this.scheduler.horizon)) this.scheduler.update(this.arrangement(events), false)
  }

  /** Der Motor hat einen Stand übernommen. Neue Spuren setzen nur beim jüngsten ein, die Regler stimmen immer. */
  private settled(ready: Promise<void>, ids: Set<string>, switched: boolean): void {
    if (switched) this.scheduler.resync()
    if (ready !== this.ready) return
    this.follow()
    const fresh = ids.size > this.live.size
    this.live = ids
    if (fresh) this.scheduler.update(this.arrangement(this.events!), false)
  }

  /** Wartet, bis die Klänge des zuletzt gesetzten Songs geladen sind. */
  async loaded(): Promise<void> {
    // Kommt beim Warten ein neuer Stand, zählt der
    for (let seen: Promise<void>[] = []; seen[0] !== this.sampled || seen[1] !== this.ready;) await Promise.all(seen = [this.sampled, this.ready])
  }

  /**
   * Lässt Töne mit eigenem Sample hören und gibt die übrigen zurück. `pitches` wie im Pattern. `mix`: Andere Töne klingen
   * dabei weiter, zum Trommeln auf den Pads.
   */
  audition(trackId: string, pitches: readonly number[], velocity: number, mix = false): number[] {
    this.pads.endAudition(mix ? pitches : undefined)
    return pitches.filter((pitch) => !this.pads.hit(trackId, pitch, velocity, this.ctx.currentTime + 0.005, true))
  }

  /** Regler und Tonhöhenrad von Hand, sofort. Der nächste Reglerstand aus dem Song gilt danach wieder. */
  control(trackId: string, event: MidiEvent): void {
    this.engine.event(trackId, event, this.ctx.currentTime)
    this.pads.event(trackId, event, this.ctx.currentTime)
  }

  /** Läuft gerade etwas, dann die Zeitachse dazu, auch beim Vorzählen. */
  get timeline(): Timeline | null {
    return this.scheduler.timeline
  }

  setOpenEnd(open: boolean): void {
    if (this.openEnd === open) return
    this.openEnd = open
    if (this.events) this.scheduler.update(this.arrangement(this.events), false)
  }

  /** Ohne Angabe ab der letzten Position, am Songende wieder von vorn. Wartet, bis die Klänge geladen sind, zählt dann vor. */
  async play(fromTick?: number): Promise<void> {
    const run = ++this.run
    this.samples?.retry()
    this.loadSamples()
    await this.loaded()
    if (run !== this.run || !this.events) return
    const from = fromTick ?? this.position()
    this.begin(fromTick === undefined && !this.openEnd && from >= this.events.endTick ? 0 : Math.max(0, from), this.click.settings.countInBars)
  }

  /** Sofort still, die Position bleibt stehen. */
  stop(): void {
    this.run++
    this.restTick = this.position()
    this.scheduler.stop()
    this.tap?.stop()
    this.frozen.stop()
    this.clips.stop()
    this.pads.stop()
    this.sidechains.stop()
    this.automation.stop()
    this.click.stop()
    this.trace?.(null)
    this.notify()
  }

  /**
   * Im Lauf geht es an der neuen Stelle weiter, sobald die Vorausschau vorbei ist, ohne neu vorzuzählen. Ein laufendes
   * Vorzählen geht zu Ende, danach beginnt der Song an der neuen Stelle.
   */
  seek(tick: number): void {
    const at = Math.max(0, tick)
    if (this.scheduler.timeline) this.begin(at, 0, this.state() === "counting")
    else this.restTick = at
  }

  /** Ein, Aus und Lautstärke wirken sofort, das Vorzählen ab dem nächsten Start. */
  setClick(settings: ClickSettings): void {
    this.click.set(settings, this.scheduler.timeline)
  }

  /** Im Lauf gilt der neue Loop nach der Vorausschau. Steht die Position schon dahinter, läuft der Song weiter. */
  setLoop(loop: Loop | null): void {
    this.loop = loop && { ...loop }
    if (this.events) this.scheduler.update(this.arrangement(this.events), true)
  }

  /** Tick mit Nachkommastellen */
  position(): number {
    if (this.state() === "counting") return this.restTick
    return this.scheduler.timeline?.tickAt(this.ctx.currentTime) ?? this.restTick
  }

  state(): TransportState {
    if (!this.scheduler.timeline) return "stopped"
    return this.ctx.currentTime < this.countUntil ? "counting" : "playing"
  }

  /** Stoppt und schaltet alle Noten aus, auch von Hand gespielte. */
  panic(): void {
    this.stop()
    this.engine.panic()
    this.tap?.stop(true)
  }

  /** Gibt die Abmeldung zurück. */
  subscribe(listener: (e: TransportEvent) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Pegel einer Audiospur wie `StudioEngine.level`, `undefined`: keine Audiospur */
  level(trackId: string): number | undefined {
    return this.audio.level(trackId)
  }

  /** Messwerte des Ablaufplaners seit dem Anlegen */
  get stats(): Readonly<Scheduler["stats"]> {
    return this.scheduler.stats
  }

  /** Stoppt und gibt den Zeitgeber frei. Der Motor gehört dem, der ihn angelegt hat. */
  dispose(): void {
    this.disposed = true
    this.stop()
    this.pads.dispose()
    this.sidechains.dispose()
    this.automation.dispose()
    this.audio.dispose()
    this.scheduler.dispose()
    this.tap?.dispose()
    this.click.dispose()
    this.listeners.clear()
  }

  /** `counting`: Das laufende Vorzählen bleibt und behält sein Ende. */
  private begin(tick: number, bars: number, counting = false): void {
    const { clock } = this.events!
    const song = this.arrangement(this.events!)
    const { beats, length } = countInBeats(this.click.map, tick, bars)
    // Tempo der Startstelle. Auf einem Tempowechsel gilt das neue, auch wenn der Tick durch Rundung knapp davor liegt.
    const here = Math.floor(tick + 1e-6)
    const rate = clock.toSeconds(here + 1) - clock.toSeconds(here)
    if (!counting) this.click.stop()
    this.frozen.stop()
    this.clips.stop()
    this.pads.stop()
    this.restTick = tick
    this.scheduler.stop()
    this.pace()
    const free = this.tap?.stop() ?? 0
    const start = this.scheduler.play(song, clock.toSeconds(tick), length * rate, Math.max(counting ? this.countUntil : 0, free))
    this.countUntil = bars > 0 || counting ? start : 0
    this.click.countIn(beats, tick, start, rate)
    this.click.begin(start)
    this.tap?.begin(start)
    // Der erste Klick gehört wie die ersten Noten gleich geplant, nicht erst beim nächsten Takt des Planers
    const line = this.scheduler.timeline!
    const limit = Math.min(this.ctx.currentTime + LOOKAHEAD_S, line.reaches(song.end))
    this.sidechains.begin(line)
    this.sidechains.plan(line, limit)
    this.automation.begin(line)
    this.automation.plan(line, limit)
    this.click.plan(line, limit)
    this.tap?.plan(line, limit)
    this.notify()
  }

  private arrangement({ tracks, clock, endTick }: SongEvents) {
    return { tracks: tracks.filter((t) => this.live.has(t.trackId) && !this.frozen.has(t.trackId)), clock, loop: this.loop, end: this.openEnd ? Infinity : clock.toSeconds(endTick) }
  }

  private ended(): void {
    this.restTick = this.events?.endTick ?? 0
    this.pads.finish()
    this.sidechains.ended()
    this.automation.ended()
    this.trace?.(null)
    this.tap?.ended()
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
