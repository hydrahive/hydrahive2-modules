import { afterEach, describe, expect, it, vi } from "vitest"
import type { MidiTrack, Song } from "../types"
import { Transport } from "./transport"
import type { EngineTrack, StudioEngine } from "./types"

const clockwork = vi.hoisted(() => ({ tick: () => undefined as void }))
vi.mock("./ticker", () => ({
  workerTicker: () => ({
    start: (t: () => void) => { clockwork.tick = t },
    stop: () => { clockwork.tick = () => undefined },
    dispose: () => undefined,
  }),
}))
afterEach(() => { clockwork.tick = () => undefined })

const track = (id: string, more: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
  parts: [{ id: `b-${id}`, pattern_id: id, tick_start: 0, length: 9600, offset: 0, mute: false }], ...more }) as MidiTrack
/** Jede Spur schlägt jede Viertel (0,5 s bei 120 BPM) ihren eigenen Ton an */
const song = (tracks: Record<string, number>, bpm = 120, id = "s"): Song => ({
  id, tempo_map: [{ tick: 0, bpm }], signature_map: [{ tick: 0, num: 4, den: 4 }], tracks: Object.keys(tracks).map((t) => track(t)),
  patterns: Object.fromEntries(Object.entries(tracks).map(([t, pitch]) =>
    [t, { name: "", kind: "notes", grid: { steps: 16, swing: 0 }, length: 9600, notes: Array.from({ length: 20 }, (_, i) => [i * 480, 240, pitch, 100]), events: [] }])),
}) as unknown as Song

function setup() {
  const ctx = { currentTime: 0 }
  const on: [string, number, number][] = []
  const loads: { tracks: EngineTrack[]; done: (switched: boolean) => void; fail: (e: unknown) => void }[] = []
  const calls: string[] = []
  const engine = {
    setTracks: (tracks: EngineTrack[]) => new Promise<boolean>((done, fail) => loads.push({ tracks, done, fail })),
    noteOn: (t: string, pitch: number, _v: number, time: number) => on.push([t, pitch, time]),
    noteOff: () => undefined, event: () => undefined, resetTrack: () => undefined, tempo: () => undefined, panic: () => calls.push("panic"),
  } as unknown as StudioEngine
  const t = new Transport(ctx as BaseAudioContext, engine)
  const log: unknown[] = []
  t.subscribe((e) => log.push(e.type === "state" ? e.state : e.type === "error" ? e.error : e.type))
  const loaded = async (i = loads.length - 1, switched = false) => { loads[i].done(switched); await flush() }
  return {
    ctx, on, loads, calls, t, log, loaded,
    async start(s: Song) { t.setSong(s); const p = t.play(0); await loaded(); await p },
    runTo(time: number) { while (ctx.currentTime < time - 1e-9) { ctx.currentTime += 0.025; clockwork.tick() } },
  }
}
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

describe("Transport: Änderungen im Lauf", () => {
  it("läuft bei neuem Tempo an derselben Songstelle weiter, auch im Loop", async () => {
    const s = setup()
    s.t.setLoop({ from: 0, to: 960 })
    await s.start(song({ a: 60 }))
    s.runTo(1.4) // Songzeit 1,3 s: zweiter Durchgang, Tick 288
    const before = s.t.position()
    s.t.setSong(song({ a: 60 }, 60))
    expect(s.t.position()).toBeCloseTo(before, 6)
    s.on.length = 0
    s.runTo(4.6)
    // Bis zur Vorausschau (1,55 s, Tick 432) altes Tempo, dann 480 Ticks je Sekunde bis zum Loop-Ende 960
    expect(s.on.map(([, , time]) => Math.round(time * 1000))).toEqual([1650, 2650, 3650, 4650])
  })
  it("ändert die Zeitachse nur bei neuem Tempo", async () => {
    const s = setup()
    await s.start(song({ a: 60 }))
    s.runTo(0.5)
    const update = vi.spyOn((s.t as unknown as { scheduler: { update: () => void } }).scheduler, "update")
    s.t.setSong(song({ a: 61 }))
    s.t.setSong(song({ a: 61 }, 90))
    expect(update.mock.calls.map((c) => (c as unknown[])[1])).toEqual([false, true])
  })
  it("setzt neue Spuren erst ein, wenn der Klang des jüngsten Stands geladen ist", async () => {
    const s = setup()
    await s.start(song({ a: 60 }))
    s.t.setSong(song({ a: 60, b: 70 }))
    s.t.setSong(song({ a: 60, b: 71 }))
    await s.loaded(1)
    s.runTo(1)
    expect(s.on.some(([t]) => t === "b")).toBe(false)
    await s.loaded(2)
    s.runTo(2)
    expect(new Set(s.on.filter(([t]) => t === "b").map(([, p]) => p))).toEqual(new Set([71]))
  })
  it("sendet die Regler neu, wenn der Motor Klänge gewechselt hat, und meldet nur den jüngsten Fehler", async () => {
    const s = setup()
    await s.start(song({ a: 60 }))
    const resync = vi.spyOn((s.t as unknown as { scheduler: { resync: () => void } }).scheduler, "resync")
    s.t.setSong(song({ a: 60 }))
    await s.loaded(1, false)
    expect(resync).toHaveBeenCalledTimes(0)
    s.t.setSong(song({ a: 60 }))
    s.t.setSong(song({ a: 60 }))
    s.loads[2].fail("alt")
    s.loads[3].fail("neu")
    await flush()
    expect(resync).toHaveBeenCalledTimes(2)
    expect(s.log).toEqual(["playing", "neu"])
  })
  it("hält bei einem anderen Song an, auf Position 0 und ohne den alten Loop", async () => {
    const s = setup()
    s.t.setLoop({ from: 0, to: 960 })
    await s.start(song({ a: 60 }))
    s.runTo(0.6)
    s.t.setSong(song({ a: 72 }, 120, "anderer"))
    expect([s.t.state(), s.t.position(), s.calls.length]).toEqual(["stopped", 0, 1])
    s.on.length = 0
    s.runTo(1)
    expect(s.on).toEqual([])
    const p = s.t.play()
    await s.loaded()
    await p
    s.runTo(3)
    expect(new Set(s.on.map(([, pitch]) => pitch))).toEqual(new Set([72]))
    expect(s.t.position()).toBeGreaterThan(960)
  })
  it("wartet beim Start auf den jüngsten Stand", async () => {
    const s = setup()
    s.t.setSong(song({ a: 60 }))
    const p = s.t.play(0)
    s.t.setSong(song({ b: 70 }))
    await s.loaded(0)
    expect(s.t.state()).toBe("stopped")
    await s.loaded(1)
    await p
    expect(s.on.map(([t]) => t)).toEqual(["b"])
  })
})
