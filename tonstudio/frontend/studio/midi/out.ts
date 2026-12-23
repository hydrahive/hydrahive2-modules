// MIDI-Ausgang: Was der Ablaufplaner für eine Spur sendet, geht an ihr Gerät. Merkt sich gehaltene Noten und den Stand
// der Regler, damit bei Stopp, Sprung, Stumm und Gerätewechsel nichts hängt und ein neues Gerät richtig einsetzt.
import { stateAt } from "../../core/chase"
import type { FlatEvent } from "../../core/flatten"
import type { MidiTap } from "../../engine/midiTap"
import { audibleIds } from "../../engine/strip"
import type { Timeline } from "../../engine/timeline"
import type { Instrument, MidiEvent, Song } from "../../types"
import { useMidi } from "./access"
import { allOff, eventBytes, noteOff, noteOn, patchBytes, pedal, resetBytes } from "./bytes"
import { ClockOut } from "./clockOut"
import { sinkOf, useSinks, type Sink } from "./sinks"
import { chosenDevice } from "./sources"
import { Wire } from "./wire"

/** Regler einer Spur seit der letzten Grundstellung. Ab `limit` Ereignissen wird auf den letzten Stand gekürzt. */
interface Log { events: FlatEvent[]; limit: number }
const MIN_LOG = 200

interface Route {
  deviceId: string
  sink: Sink
  instrument: Instrument
  /** Tonhöhe → Uhrzeit des gesendeten Endes. Das Ende kann noch vorausgeplant sein, `Infinity`: noch keines. */
  held: Map<number, number>
  /** Von uns verstellte Regler */
  touched: Set<number>
  /** Uhrzeit des Einstiegs. `null`: Das Gerät hat noch keine Grundstellung. */
  entry: number | null
}

export class MidiOut implements MidiTap {
  private readonly ctx: AudioContext
  private readonly wire: Wire
  private readonly clocks: ClockOut
  private readonly routes = new Map<string, Route>()
  /** Auch für Spuren ohne Gerät: Es kann im Lauf dazukommen. */
  private readonly logs = new Map<string, Log>()
  private song: Song | null = null
  private audible: ReadonlySet<string> = new Set()
  private readonly offs: (() => void)[]

  constructor(ctx: AudioContext) {
    this.ctx = ctx
    this.wire = new Wire(ctx)
    this.clocks = new ClockOut(this.wire)
    // Beim Schließen der Seite spielte das Gerät sonst weiter.
    const leave = () => void this.stop()
    globalThis.addEventListener?.("pagehide", leave)
    this.offs = [useMidi.subscribe(() => this.sync()), useSinks.subscribe(() => this.sync()),
      () => globalThis.removeEventListener?.("pagehide", leave)]
    this.sync()
  }

  setSong(song: Song): void {
    this.song = song
    this.audible = audibleIds(song.tracks, song.groups)
    this.sync()
    // Klingt sie wieder, setzt sie mit Grundstellung und Reglerstand neu ein.
    for (const [id, route] of this.routes) if (!this.audible.has(id)) this.release(route)
  }

  silent(trackId: string): boolean {
    return this.routes.get(trackId)?.sink.silent ?? false
  }

  noteOn(trackId: string, pitch: number, velocity: number, time: number): void {
    const route = this.routeOf(trackId)
    if (!route) return
    this.enter(trackId, route, time)
    route.held.set(pitch, Infinity)
    this.wire.at(route.deviceId, noteOn(route.sink.channel, pitch, velocity), time)
  }

  noteOff(trackId: string, pitch: number, time: number): void {
    const route = this.routes.get(trackId)
    if (route?.held.get(pitch) !== Infinity) return
    route.held.set(pitch, time)
    this.wire.at(route.deviceId, noteOff(route.sink.channel, pitch), time)
  }

  event(trackId: string, event: MidiEvent, time: number): void {
    const route = this.routeOf(trackId)
    if (route) {
      this.enter(trackId, route, time)
      this.control(route, event, time)
    }
    const log = this.logs.get(trackId) ?? { events: [], limit: MIN_LOG }
    this.logs.set(trackId, log)
    log.events.push({ time: 0, type: "event", event })
    if (log.events.length <= log.limit) return
    log.events = stateAt(log.events, Infinity).map((e) => ({ time: 0, type: "event", event: e }))
    log.limit = Math.max(MIN_LOG, 2 * log.events.length)
  }

  reset(trackId: string, time: number): void {
    this.logs.delete(trackId)
    const route = this.routeOf(trackId)
    if (!route) return
    if (route.entry === null) this.enter(trackId, route, time)
    else this.wire.at(route.deviceId, this.resetOf(route), time)
  }

  begin(at: number): void {
    this.clocks.begin(at)
  }

  plan(line: Timeline, limit: number): void {
    this.wire.clock.sample()
    this.clocks.plan(line, limit)
  }

  stop(all = false): number {
    this.wire.clock.sample()
    const running = [...this.routes.values()].filter((r) => all || r.entry !== null)
    const devices = new Set([...running.map((r) => r.deviceId), ...this.clocks.running()])
    for (const id of devices) {
      this.wire.clear(id)
      const mine = running.filter((r) => r.deviceId === id)
      // Was klingt, endet sofort. Lässt sich Geplantes nicht zurücknehmen, muss dahinter noch einmal alles aus.
      for (const route of mine) this.wire.now(id, this.silence(route))
      for (const route of mine) this.wire.soon(id, [...this.silence(route), ...this.resetOf(route)])
    }
    this.clocks.stop()
    for (const route of running) this.forget(route)
    this.logs.clear()
    return this.wire.free()
  }

  ended(): void {
    this.clocks.stop()
    for (const route of this.routes.values()) if (route.entry !== null) this.forget(route)
    this.logs.clear()
  }

  dispose(): void {
    for (const off of this.offs) off()
    this.stop()
    this.routes.clear()
  }

  /** Weg einer Spur, die gerade klingt */
  private routeOf(trackId: string): Route | undefined {
    return this.audible.has(trackId) ? this.routes.get(trackId) : undefined
  }

  private silence({ sink: { channel }, held }: Route): number[] {
    const now = this.ctx.currentTime
    return [...[...held].flatMap(([pitch, end]) => (end > now ? noteOff(channel, pitch) : [])), ...allOff(channel)]
  }

  private forget(route: Route): void {
    route.held.clear()
    route.entry = null
  }

  /** Gleicht die Wege mit Auswahl und angesteckten Geräten ab. */
  private sync(): void {
    const { outputs } = useMidi.getState()
    this.clocks.sync(outputs)
    const tracks = new Map((this.song?.tracks ?? []).map((t) => [t.id, t]))
    for (const id of [...this.routes.keys()]) if (!tracks.has(id)) this.close(id)
    for (const [id, track] of tracks) {
      if (track.kind !== "midi") continue
      const sink = sinkOf(id)
      const device = chosenDevice(sink, outputs)
      const route = this.routes.get(id)
      if (!device || device.busy) {
        this.close(id)
      } else if (route && route.deviceId === device.id && route.sink.channel === sink.channel && route.sink.program === sink.program) {
        const { bank, program } = route.instrument
        Object.assign(route, { sink, instrument: track.instrument })
        const changed = bank !== track.instrument.bank || program !== track.instrument.program
        if (changed && sink.program && route.entry !== null) this.wire.soon(device.id, patchBytes(sink.channel, track.instrument))
      } else {
        this.close(id)
        this.routes.set(id, { deviceId: device.id, sink, instrument: track.instrument, held: new Map(), touched: new Set(), entry: null })
      }
    }
  }

  private close(trackId: string): void {
    const route = this.routes.get(trackId)
    if (!route) return
    this.routes.delete(trackId)
    this.release(route)
  }

  /** Lässt los, was die Spur hält. „Alle Noten aus“ nur, wenn keine andere Spur auf dem Kanal spielt. */
  private release(route: Route): void {
    if (route.entry === null) return
    const { deviceId, sink: { channel }, held } = route
    const shared = [...this.routes.values()].some((r) => r !== route && r.entry !== null && r.deviceId === deviceId && r.sink.channel === channel)
    const open = [...held].filter(([, end]) => end === Infinity).flatMap(([pitch]) => noteOff(channel, pitch))
    this.wire.soon(deviceId, [...open, ...(shared ? [] : allOff(channel))])
    this.forget(route)
  }

  private resetOf(route: Route): number[] {
    return resetBytes(route.sink.channel, route.touched, route.sink.program ? route.instrument : null)
  }

  /** Erstes Ereignis für dieses Gerät: Grundstellung und Reglerstand, möglichst schon vor der ersten Note. */
  private enter(trackId: string, route: Route, time: number): void {
    if (route.entry !== null) return
    route.entry = time
    this.wire.soon(route.deviceId, [...pedal(route.sink.channel, 0), ...this.resetOf(route)], time)
    for (const event of stateAt(this.logs.get(trackId)?.events ?? [], Infinity)) this.control(route, event, time)
  }

  private control(route: Route, event: MidiEvent, time: number): void {
    const bytes = eventBytes(route.sink.channel, event, route.sink.program)
    if (event[1] === "cc") route.touched.add(event[2])
    if (time === route.entry) this.wire.soon(route.deviceId, bytes, time)
    else this.wire.at(route.deviceId, bytes, time)
  }
}
