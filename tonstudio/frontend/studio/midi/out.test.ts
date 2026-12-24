// Ablaufplaner, Transport und Ausgang zusammen: Was kommt beim nachgebildeten Gerät an, und hängt am Ende etwas?
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { Transport } from "../../engine/transport"
import type { StudioEngine } from "../../engine/types"
import type { MidiEvent, MidiTrack, Note, Song } from "../../types"
import { useStudio } from "../store"
import { connect, disconnect } from "./access"
import { FakeAccess, fakeBrowser, FakeOutput } from "./fakeMidi.test.helper"
import { MidiOut } from "./out"
import { chooseSink, setClock, useSinks } from "./sinks"

const clockwork = vi.hoisted(() => ({ tick: () => undefined as void }))
vi.mock("../../engine/ticker", () => ({
  workerTicker: () => ({ start: (t: () => void) => { clockwork.tick = t }, stop: () => { clockwork.tick = () => undefined }, dispose: () => undefined }),
}))

const track = (id: string, more: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
  instrument: { soundfont: "builtin", bank: 0, program: 4, drums: false, drum_map: "gm" },
  parts: [{ id: `b-${id}`, pattern_id: "p", tick_start: 0, length: 3840, offset: 0, mute: false }], ...more }) as MidiTrack
const VIERTEL: Note[] = Array.from({ length: 8 }, (_, i) => [i * 480, 400, 60 + i, 100])
const song = (tracks: MidiTrack[], notes = VIERTEL, events: MidiEvent[] = [], bpm = 120) => ({
  id: "s", tempo_map: [{ tick: 0, bpm }], signature_map: [{ tick: 0, num: 4, den: 4 }], tracks,
  patterns: { p: { name: "", kind: "notes", grid: { steps: 16, swing: 0 }, length: 3840, notes, events } } }) as unknown as Song

let ctx: { currentTime: number; state: string; baseLatency: number }
let access: FakeAccess
let out: FakeOutput
let t: Transport
let heard: number[]
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }
const runTo = (time: number) => { while (ctx.currentTime < time - 1e-9) { ctx.currentTime += 0.025; vi.advanceTimersByTime(25); clockwork.tick() } }
const put = (s: Song) => { useStudio.setState({ song: s }); t.setSong(s) }

async function setup(s: Song, clearable = false) {
  out = new FakeOutput("g", "Synth", clearable)
  access = new FakeAccess(out)
  fakeBrowser(access)
  await connect()
  ctx = { currentTime: 0, state: "running", baseLatency: 0 }
  heard = []
  const engine = { setTracks: async () => false, noteOn: (_: string, p: number) => heard.push(p), noteOff: () => undefined, event: () => undefined,
    resetTrack: () => undefined, tempo: () => undefined, panic: () => undefined } as unknown as StudioEngine
  t = new Transport(ctx as unknown as BaseAudioContext, engine, {} as AudioNode, null, new MidiOut(ctx as unknown as AudioContext))
  put(s)
  await flush()
}
/** Einzelne Meldungen nach Zeit, wie das Gerät sie abarbeitet. `at`: ms nach dem Nullpunkt der Uhr */
const arrived = () => out.sent.flatMap(({ bytes, stamp }) => {
  const list: { at: number; m: number[] }[] = []
  for (let i = 0; i < bytes.length;) {
    const size = bytes[i] >= 0xf8 ? 1 : bytes[i] === 0xf2 || ![0xc0, 0xd0].includes(bytes[i] & 0xf0) ? 3 : 2
    list.push({ at: Math.round((stamp - 1000) * 100) / 100, m: bytes.slice(i, i += size) })
  }
  return list
}).sort((a, b) => a.at - b.at)
const ons = () => arrived().filter(({ m }) => (m[0] & 0xf0) === 0x90)
/** Ohne Hilfe von CC 123: Jede Note braucht ihr eigenes Ende. */
const hanging = () => {
  const keys = new Set<string>()
  for (const { m } of arrived()) {
    if ((m[0] & 0xf0) === 0x90) keys.add(`${m[0] & 15} ${m[1]}`)
    if ((m[0] & 0xf0) === 0x80) keys.delete(`${m[0] & 15} ${m[1]}`)
  }
  return [...keys]
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] })
  vi.setSystemTime(0)
  vi.advanceTimersByTime(1000 - performance.now())
  const store = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
})
afterEach(() => { t.dispose(); disconnect(); useSinks.setState({ sinks: {}, clocks: [] }); useStudio.setState({ song: null }); vi.useRealTimers(); vi.unstubAllGlobals() })
const choose = (more = {}, id = "a") => chooseSink(id, { device: { id: "g", name: "Synth" }, ...more })

it("ohne Auswahl geht nichts hinaus, danach Noten zur geplanten Zeit mit transpose, Anschlag und Versatz", async () => {
  await setup(song([track("a", { transpose: 12, velocity_offset: 7, delay_ms: 30 })]))
  await t.play(0)
  runTo(0.3)
  t.stop()
  expect(out.sent).toEqual([])
  choose({ channel: 3 })
  const zero = ctx.currentTime
  await t.play(0)
  runTo(zero + 1.2)
  const [first, second] = ons()
  expect([first.m, second.m, second.at - first.at]).toEqual([[0x92, 72, 107], [0x92, 73, 107], 500])
  expect(first.at).toBeCloseTo((zero + 0.13) * 1000, 0)
  expect(arrived().filter(({ m }) => m[0] === 0xc2).map(({ m }) => m[1])).toEqual([4])
})

it.each([true, false])("Stopp und Sprung: nichts hängt (Zurücknehmen möglich: %s)", async (clearable) => {
  await setup(song([track("a")]), clearable)
  choose()
  await t.play(0)
  for (const time of [0.3, 0.47, 0.5, 0.58]) {
    runTo(time)
    t.seek(960)
  }
  runTo(1.55)
  t.stop()
  runTo(3)
  expect(hanging()).toEqual([])
  expect(ons().length).toBeGreaterThan(2)
  expect(arrived().slice(-30).some(({ m }) => m[1] === 123)).toBe(true)
})

it("Stumm und Solo beenden den Ton, danach setzt die Spur mit ihrem Reglerstand wieder ein", async () => {
  const events: MidiEvent[] = [[0, "cc", 7, 90], [0, "cc", 64, 127]]
  await setup(song([track("a"), track("b")], VIERTEL, events))
  choose()
  await t.play(0)
  runTo(0.3)
  put(song([track("a"), track("b", { solo: true })], VIERTEL, events))
  expect(hanging()).toEqual([])
  const before = ons().length
  runTo(1.1)
  expect(ons().length).toBe(before)
  out.sent = []
  put(song([track("a"), track("b")], VIERTEL, events))
  runTo(1.7)
  const all = arrived(), note = all.findIndex(({ m }) => m[0] === 0x90)
  expect(all.slice(0, note).map(({ m }) => m)).toEqual(expect.arrayContaining([[0xb0, 7, 90], [0xb0, 64, 127]]))
})

it("„Klang im Studio stumm“ gilt nur, solange das Gerät da ist", async () => {
  await setup(song([track("a")]))
  choose({ silent: true })
  await t.play(0)
  runTo(1)
  expect([heard, ons().length]).toEqual([[], 3])
  access.unplug(out)
  runTo(2.2)
  expect(heard.length).toBeGreaterThan(1)
  out.sent = []
  access.plug(out)
  runTo(3)
  expect([ons().length > 0, out.sent[0].bytes.slice(0, 3)]).toEqual([true, [0xb0, 64, 0]])
})

it("anderer Kanal, Ausschalten und anderer Song mitten im Ton: nichts hängt", async () => {
  await setup(song([track("a")]))
  choose()
  await t.play(0)
  runTo(0.3)
  choose({ channel: 5 })
  expect(hanging()).toEqual([])
  runTo(0.8)
  put({ ...song([track("a")]), id: "s2" })
  expect(hanging()).toEqual([])
  put(song([track("a")]))
  await flush()
  await t.play(0)
  runTo(ctx.currentTime + 0.3)
  disconnect()
  expect([hanging(), ons().length]).toEqual([[], 3])
})

const sync = () => arrived().filter(({ m }) => m[0] >= 0xf0)
it("Clock: Start, 24 je Viertel, beim Loop Stopp, Position und Weiter, am Ende Stopp", async () => {
  await setup(song([track("a")]))
  setClock({ id: "g", name: "Synth" }, true)
  t.setLoop({ from: 480, to: 960 })
  await t.play(0)
  runTo(1.62)
  t.stop()
  const all = sync(), pulses = all.filter(({ m }) => m[0] === 0xf8)
  const zero = pulses[0].at
  expect(all[0]).toEqual({ at: zero - 2, m: [0xfa] })
  expect(Math.max(...pulses.map(({ at }, i) => Math.abs(at - zero - i * 500 / 24)))).toBeLessThan(0.02)
  const others = all.filter(({ m }) => m[0] !== 0xf8).map(({ at, m }) => [Math.round(at - zero), ...m])
  expect(others.slice(1, 7)).toEqual([[998, 0xfc], [998, 0xf2, 4, 0], [998, 0xfb], [1498, 0xfc], [1498, 0xf2, 4, 0], [1498, 0xfb]])
  expect(all.at(-1)!.m).toEqual([0xfc])
})

it("Clock: mitten im Sechzehntel geht es beim nächsten los, das Songende hält an, neues Tempo gilt im Lauf", async () => {
  await setup(song([track("a")]))
  setClock({ id: "g", name: "Synth" }, true)
  await t.play(500)
  runTo(0.6)
  const first = sync().find(({ m }) => m[0] === 0xf2)!
  expect(first.m).toEqual([0xf2, 5, 0])
  expect(first.at).toBeCloseTo(100 + 100 / 0.96 - 2, 0)
  put(song([track("a")], VIERTEL, [], 60))
  runTo(1.6)
  const pulses = sync().filter(({ m }) => m[0] === 0xf8).map(({ at }) => at)
  expect(pulses.at(-1)! - pulses.at(-2)!).toBeCloseTo(1000 / 24, 1)
  t.seek(3600)
  runTo(3)
  expect([t.state(), sync().at(-1)!.m]).toEqual(["stopped", [0xfc]])
})
