// MIDI-Ausgang: Was der Ablaufplaner für eine Spur sendet, geht an ihr Gerät. Merkt sich gehaltene Noten und den Stand
// der Regler, damit bei Stopp, Sprung, Stumm und Gerätewechsel nichts hängt und ein neues Gerät richtig einsetzt.
import { stateAt } from "../../core/chase"
import type { FlatEvent } from "../../core/flatten"
import type { MidiTap } from "../../engine/midiTap"
import { audibleIds } from "../../engine/strip"
import type { Timeline } from "../../engine/timeline"
import type { Instrument, MidiEvent, Song } from "../../types"
import { useMidi } from "./access"
import { allOff, eventBytes, noteOff, noteOn, pedal, resetBytes } from "./bytes"
import { ClockOut } from "./clockOut"
import { sinkOf, useSinks, type Sink } from "./sinks"
import { chosenDevice } from "./sources"
import { Wire } from "./wire"

/** Ab so vielen Ereignissen wird das Protokoll auf den letzten Stand gekürzt. */
const MAX_LOG = 200

interface Route {
  deviceId: string
  sink: Sink
  instrument: Instrument
  held: Set<number>
  /** Von uns verstellte Regler */
  touched: Set<number>
  /** Uhrzeit des Einstiegs. `null`: Das Gerät hat noch keine Grundstellung. */
  entry: number | null
}

export class MidiOut implements MidiTap {
  private readonly wire: Wire
  private readonly clocks: ClockOut
  private readonly routes = new Map<string, Route>()
  /** Regler je Spur seit der letzten Grundstellung, auch ohne Gerät */
  private readonly logs = new Map<string, FlatEvent[]>()
  private song: Song | null = null
  private audible: ReadonlySet<string> = new Set()
  private readonly offs: (() => void)[]

  constructor(ctx: AudioContext) {
    this.wire = new Wire(ctx)
    this.clocks = new ClockOut(this.wire)
    this.offs = [useMidi.subscribe(() => this.sync()), useSinks.subscribe(() => this.sync())]
    this.sync()
  }

  setSong(song: Song): void {
    this.song = song
    this.audible = audibleIds(song.tracks, song.groups)
    this.sync()
    for (const [id, route] of this.routes) if (!this.audible.has(id)) this.release(route)
  }

  silent(trackId: string): boolean {
    return this.routes.get(trackId)?.sink.silent ?? false
  }

  noteOn(trackId: string, pitch: number, velocity: number, time: number): void {
    const route = this.routes.get(trackId)
    if (!route || !this.audible.has(trackId)) return
    this.enter(trackId, route, time)
    route.held.add(pitch)
    this.wire.at(route.deviceId, noteOn(route.sink.channel, pitch, velocity), time)
  }

  noteOff(trackId: string, pitch: number, time: number): void {
    const route = this.routes.get(trackId)
    if (route?.held.delete(pitch)) this.wire.at(route.deviceId, noteOff(route.sink.channel, pitch), time)
  }

  event(trackId: string, event: MidiEvent, time: number): void {
    const route = this.routes.get(trackId)
    if (route) {
      this.enter(trackId, route, time)
      this.control(route, event, time)
    }
    const log = [...(this.logs.get(trackId) ?? []), { time: 0, type: "event" as const, event }]
    this.logs.set(trackId, log.length > MAX_LOG ? stateAt(log, Infinity).map((e) => ({ time: 0, type: "event", event: e })) : log)
  }

  reset(trackId: string, time: number): void {
    this.logs.set(trackId, [])
    const route = this.routes.get(trackId)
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

  stop(): number {
    const running = [...this.routes.values()].filter((r) => r.entry !== null)
    const devices = new Set([...running.map((r) => r.deviceId), ...this.clocks.running()])
    for (const id of devices) {
      const cleared = this.wire.clear(id)
      const mine = running.filter((r) => r.deviceId === id)
      // Was klingt, endet sofort. Lässt sich Geplantes nicht zurücknehmen, kommt dahinter noch einmal alles aus.
      for (const { sink, held } of mine) this.wire.now(id, [...[...held].flatMap((p) => noteOff(sink.channel, p)), ...allOff(sink.channel)])
      if (!cleared) for (const { sink, held } of mine) this.wire.soon(id, [...[...held].flatMap((p) => noteOff(sink.channel, p)), ...allOff(sink.channel)])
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
        Object.assign(route, { sink, instrument: track.instrument })
      } else {
        this.close(id)
        this.routes.set(id, { deviceId: device.id, sink, instrument: track.instrument, held: new Set(), touched: new Set(), entry: null })
      }
    }
  }

  private close(trackId: string): void {
    const route = this.routes.get(trackId)
    if (!route) return
    this.routes.delete(trackId)
    if (route.entry !== null) this.release(route)
  }

  /** Lässt los, was die Spur hält. „Alle Noten aus“ nur, wenn keine andere Spur auf dem Kanal spielt. */
  private release(route: Route): void {
    const { deviceId, sink: { channel }, held } = route
    if (route.entry === null) return
    const shared = [...this.routes.values()].some((r) => r !== route && r.entry !== null && r.deviceId === deviceId && r.sink.channel === channel)
    this.wire.soon(deviceId, [...[...held].flatMap((p) => noteOff(channel, p)), ...(shared ? [] : allOff(channel))])
    held.clear()
  }

  private resetOf(route: Route): number[] {
    const bytes = resetBytes(route.sink.channel, route.touched, route.sink.program ? route.instrument : null)
    route.touched.clear()
    return bytes
  }

  /** Erstes Ereignis für dieses Gerät: Grundstellung und Reglerstand, möglichst schon vor der ersten Note. */
  private enter(trackId: string, route: Route, time: number): void {
    if (route.entry !== null) return
    route.entry = time
    this.wire.soon(route.deviceId, [...pedal(route.sink.channel, 0), ...this.resetOf(route)], time)
    for (const event of stateAt(this.logs.get(trackId) ?? [], Infinity)) this.control(route, event, time)
  }

  private control(route: Route, event: MidiEvent, time: number): void {
    const bytes = eventBytes(route.sink.channel, event, route.sink.program)
    if (event[1] === "cc") route.touched.add(event[2])
    if (time === route.entry) this.wire.soon(route.deviceId, bytes, time)
    else this.wire.at(route.deviceId, bytes, time)
  }
}
