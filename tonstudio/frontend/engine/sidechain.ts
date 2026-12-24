// Seitenketten der Wiedergabe. MIDI-Spuren lösen mit ihren Noten aus, auf derselben Zeitachse wie der Ablaufplaner, auch
// stumm oder eingefroren. Audiospuren lösen mit ihrem Pegel vor Fader und Stumm aus, siehe Follower.
import { firstAt } from "../core/chase"
import type { TempoClock } from "../core/time"
import type { Sidechain } from "../edit/dynamicsModel"
import type { Channel } from "../edit/effects"
import type { Song } from "../types"
import { dbGain, Envelope, triggersOf, type Hold, type Trigger } from "./duck"
import { Follower } from "./follower"
import { ramp } from "./gain"
import type { LaneInput } from "./lane"
import type { SongEvents } from "./songEvents"
import { convert, secondIn, type Timeline } from "./timeline"

/** Gleicht Rundung aus, damit die Note genau an der Startstelle nicht fehlt */
const ROUNDING_S = 1e-6

/** Seitenketten, die gerade gelten: eingeschaltet, und ihr Auslöser ist im Song. */
export function activeChains(song: Song): { channel: Channel; chain: Sidechain; source: Song["tracks"][number] }[] {
  const all = [...song.tracks.map((x) => ({ kind: "track" as const, x })), ...(song.groups ?? []).map((x) => ({ kind: "group" as const, x }))]
  return all.flatMap(({ kind, x }) => {
    const chain = x.sidechain
    const source = chain?.on ? song.tracks.find((t) => t.id === chain.source) : undefined
    return chain && source && !(kind === "track" && source.id === x.id) ? [{ channel: { kind, id: x.id }, chain, source }] : []
  })
}

/** Eine Spur oder Gruppe, die auf Noten hört */
class Duck {
  readonly envelope: Envelope
  chain: Sidechain
  triggers: readonly Trigger[] = []
  /** Woraus `triggers` stammen */
  private from: unknown[] = []
  private delay = 0
  /** Uhrzeit ohne Versatz, wie `Lane.until` */
  private until = Infinity
  /** Letzter Start oder Loop-Sprung, ebenso ohne Versatz. Was davor anfing, klingt nicht mehr. */
  private since = -Infinity
  /** Neue Noten: Welche davon klingt gerade? */
  private stale = false

  constructor(chain: Sidechain) {
    this.chain = chain
    this.envelope = new Envelope(null, 0)
  }

  read(chain: Sidechain, { events, delay = 0 }: LaneInput, transpose: number, drums: boolean, horizon: number): void {
    this.chain = chain
    if (delay !== this.delay && this.until !== Infinity) this.until = Math.max(this.until, horizon - delay)
    this.delay = delay
    const from = [events, chain.pitch, transpose, drums]
    if (from.every((v, i) => v === this.from[i])) return
    this.from = from
    this.triggers = triggersOf(events, chain.pitch, transpose, drums)
    this.stale = true
  }

  begin(start: number, fromStart: boolean): void {
    this.since = this.until = fromStart && this.delay < 0 ? start : start - this.delay
    this.stale = false
    this.envelope.db = 0
    this.envelope.done = start
    this.envelope.held = -Infinity
  }

  /** Kommt im Lauf dazu, vielleicht mitten in einem Ton. */
  join(line: Timeline, horizon: number): void {
    this.begin(Math.max(horizon, line.start), false)
    const span = line.spanAt(this.until)
    this.since = span.jump ? span.at : line.start
    this.stale = true
  }

  /** Neuer Regler. Steht die Spur gerade unten, fährt er weich dorthin, statt am Notenende zu springen. */
  aim(ctx: BaseAudioContext, param: AudioParam | null): void {
    const { envelope } = this
    if (envelope.param === param) return
    envelope.param = param
    if (param && !this.idle && envelope.db !== 0 && envelope.done > ctx.currentTime) ramp(ctx, param, dbGain(envelope.db), envelope.done - ctx.currentTime)
  }

  /** Bis wann halten die Töne, die schon begonnen haben? */
  private holding(line: Timeline, clock: TempoClock): number {
    const span = line.spanAt(this.until)
    const second = convert(secondIn(span, this.until), span.clock, clock)
    const place = (time: number) => span.at + (convert(time, clock, span.clock) - span.second)
    let held = -Infinity
    for (const { time, end } of this.triggers) {
      if (time >= second - ROUNDING_S) break
      if (place(time) >= this.since - ROUNDING_S) held = Math.max(held, place(end), place(time) + this.chain.attack_ms / 1000)
    }
    return held + this.delay
  }

  get idle(): boolean {
    return this.until === Infinity
  }

  rest(): void {
    this.until = Infinity
  }

  plan(line: Timeline, clock: TempoClock, limit: number): void {
    const holds: Hold[] = []
    // Erst hier: Mit den Noten kann sich auch das Tempo geändert haben, jetzt kennt es die Zeitachse.
    if (this.stale) this.envelope.held = this.holding(line, clock)
    this.stale = false
    while (this.until < limit - this.delay) {
      const span = line.spanAt(this.until)
      if (span.jump && span.at === this.until) {
        // Am Loop-Punkt enden gehaltene Töne.
        const cut = this.until + this.delay
        for (const h of holds) h.until = Math.min(h.until, cut)
        this.envelope.held = Math.min(this.envelope.held, cut)
        this.since = this.until
      }
      const stop = Math.min(limit - this.delay, span.until)
      const second = convert(secondIn(span, this.until), span.clock, clock)
      const place = (time: number) => span.at + (convert(time, clock, span.clock) - span.second) + this.delay
      for (let i = firstAt(this.triggers as never, second - ROUNDING_S); i < this.triggers.length; i++) {
        const at = place(this.triggers[i].time)
        if (at - this.delay >= stop) break
        const end = place(this.triggers[i].end)
        const start = Math.max(at, line.start)
        if (at < line.start - ROUNDING_S && end <= line.start) continue          // ganz vor dem Songanfang
        holds.push({ at: start, until: Math.max(end, start + this.chain.attack_ms / 1000) })
      }
      this.until = stop
    }
    this.envelope.advance(limit, this.chain, holds)
  }
}

export interface DuckTargets {
  /** Regler der Absenkung eines Kanalzugs, `null`: Es gibt ihn noch nicht. */
  duck(channel: Channel): AudioParam | null
  /** Klang einer Audiospur vor Fader und Stumm */
  tap(trackId: string): AudioNode | null
}

export class Sidechains {
  private readonly ctx: BaseAudioContext
  private readonly targets: DuckTargets
  private readonly ducks = new Map<string, Duck>()
  private readonly followers = new Map<string, Follower>()
  private clock: TempoClock | null = null

  constructor(ctx: BaseAudioContext, targets: DuckTargets) {
    this.ctx = ctx
    this.targets = targets
  }

  /** Auch im Lauf. `horizon`: Bis dahin ist schon geplant. Noch einmal aufrufen, wenn Kanalzüge dazugekommen sind. */
  set(song: Song, { tracks, clock }: SongEvents, line: Timeline | null, horizon: number): void {
    this.clock = clock
    const seen = new Set<string>()
    for (const { channel, chain, source } of activeChains(song)) {
      const name = `${channel.kind} ${channel.id}`
      const param = this.targets.duck(channel)
      if (source.kind === "midi") {
        const events = tracks.find((t) => t.trackId === source.id)
        if (!events) continue
        seen.add(`notes ${name}`)
        let duck = this.ducks.get(name)
        const fresh = !duck
        if (!duck) this.ducks.set(name, duck = new Duck(chain))
        duck.read(chain, events, source.transpose, source.instrument.drums, horizon)
        duck.aim(this.ctx, param)
        if (fresh && line) duck.join(line, horizon)
      } else {
        const tap = this.targets.tap(source.id)
        if (!tap || !param) continue
        seen.add(`level ${name}`)
        const old = this.followers.get(name)
        if (old?.fits(tap, param)) old.set(chain)
        else {
          old?.dispose()
          this.followers.set(name, new Follower(this.ctx, tap, param, chain))
        }
      }
    }
    for (const [name, duck] of this.ducks) {
      if (seen.has(`notes ${name}`)) continue
      this.release(duck)
      this.ducks.delete(name)
    }
    for (const [name, follower] of this.followers) {
      if (seen.has(`level ${name}`)) continue
      follower.dispose()
      this.followers.delete(name)
    }
  }

  /** Neuer Start: Der Song erklingt ab `line.start`. */
  begin(line: Timeline): void {
    for (const duck of this.ducks.values()) {
      this.release(duck)
      duck.begin(line.start, line.spanAt(line.start).second === 0)
    }
  }

  plan(line: Timeline, limit: number): void {
    for (const duck of this.ducks.values()) if (this.clock && !duck.idle && limit !== Infinity) duck.plan(line, this.clock, limit)
  }

  /** Stopp: gleich wieder volle Lautstärke. */
  stop(): void {
    for (const duck of this.ducks.values()) {
      this.release(duck)
      duck.rest()
    }
  }

  /** Songende: Was unten ist, kommt noch in Ruhe herauf. */
  ended(): void {
    for (const duck of this.ducks.values()) {
      const { envelope, chain } = duck
      if (!duck.idle) envelope.advance(Math.max(envelope.done, Math.min(envelope.held, envelope.done + 1)) + chain.release_ms / 1000 + 0.01, chain, [])
      duck.rest()
    }
  }

  dispose(): void {
    this.stop()
    for (const follower of this.followers.values()) follower.dispose()
    this.followers.clear()
    this.ducks.clear()
  }

  private release({ envelope }: Duck): void {
    if (envelope.param) ramp(this.ctx, envelope.param, 1)
    envelope.db = 0
  }
}
