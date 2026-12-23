import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Song } from "../../types"
import { useStudio } from "../store"
import { attachDevices, clearOutput, connect, disconnect, sendTo, useMidi } from "./access"
import { FakeAccess, fakeBrowser, FakeInput, FakeOutput, settle } from "./fakeMidi.test.helper"
import { chooseSink, hasClock, NOWHERE, parseClocks, parseSinks, setClock, sinkOf, useSinks } from "./sinks"

const outputs = () => useMidi.getState().outputs
const open = (id: string) => useStudio.setState({ song: { id, tracks: [{ id: "a", kind: "midi", instrument: {} }, { id: "b", kind: "midi", instrument: {} }, { id: "x", kind: "audio" }] } as unknown as Song })

beforeEach(() => {
  attachDevices({ message: () => undefined, gone: () => undefined })
  fakeBrowser(new FakeAccess())
  disconnect()
  const store = new Map<string, string>()
  vi.stubGlobal("localStorage", { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
  useStudio.setState({ song: null })
  useSinks.setState({ clocks: [] })
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

it.each([false, true])("Ausgänge: gesäuberter Name, belegt, an- und abstecken (verschwindet aus der Liste: %s)", async (forget) => {
  const a = new FakeOutput("a", " Syn\u0000th\n 1 "), b = new FakeOutput("b"), access = new FakeAccess(new FakeInput("a"), a)
  b.taken = true
  fakeBrowser(access)
  await connect()
  access.plug(b)
  await settle()
  expect(outputs()).toEqual([{ id: "a", name: "Synth 1", busy: false }, { id: "b", name: "b", busy: true }])
  sendTo("a", [0x90, 60, 100], 12)
  access.unplug(a, forget)
  sendTo("a", [0x80, 60, 0], 13)
  expect([outputs().map((d) => d.id), a.sent]).toEqual([["b"], [{ bytes: [0x90, 60, 100], stamp: 12 }]])
  expect(useMidi.getState().devices.map((d) => d.id)).toEqual(["a"])
})

it("Ausschalten meldet erst und schließt danach: Das Ende der Töne geht noch hinaus", async () => {
  const a = new FakeOutput("a")
  fakeBrowser(new FakeAccess(a))
  await connect()
  vi.useFakeTimers()
  const off = useMidi.subscribe((s) => { if (s.outputs.length === 0) sendTo("a", [0x80, 60, 0], 1) })
  disconnect()
  off()
  expect([a.sent.length, a.close.mock.calls.length]).toEqual([1, 0])
  vi.advanceTimersByTime(500)
  expect(a.close).toHaveBeenCalledTimes(1)
})

it("nimmt Vorausgeplantes nur zurück, wo der Browser es kann", async () => {
  fakeBrowser(new FakeAccess(new FakeOutput("a", "a", true), new FakeOutput("b")))
  await connect()
  expect([clearOutput("a"), clearOutput("b"), clearOutput("weg")]).toEqual([true, false, false])
})

it("merkt sich Gerät, Kanal und „stumm“ je Spur und Song", () => {
  open("s1")
  expect(sinkOf("a")).toBe(NOWHERE)
  chooseSink("a", { device: { id: "d", name: "Synth" }, channel: 10 })
  chooseSink("a", { silent: true })
  chooseSink("b", { channel: 17 })
  chooseSink("x", { channel: 2 })
  open("s2")
  expect(sinkOf("a")).toBe(NOWHERE)
  open("s1")
  expect(useSinks.getState().sinks).toEqual({ a: { device: { id: "d", name: "Synth" }, channel: 10, silent: true, program: true } })
})

it("Schlagzeug beginnt auf Kanal 10", () => {
  useStudio.setState({ song: { id: "s", tracks: [{ id: "d", kind: "midi", instrument: { drums: true } }] } as unknown as Song })
  chooseSink("d", { device: { id: "x", name: "X" } })
  expect(sinkOf("d").channel).toBe(10)
  chooseSink("d", { channel: 3 })
  expect(sinkOf("d").channel).toBe(3)
})

it("Unlesbares entfällt", () => {
  expect(parseSinks(`{"a":{"device":null,"channel":3},"b":{"device":{"id":1},"channel":3},"c":{"device":null,"channel":0},"d":null}`)).toEqual({ a: { device: null, channel: 3, silent: false, program: true } })
  expect([parseSinks("{"), parseSinks("null"), parseClocks(""), parseClocks("{}"), parseClocks(`[{"id":"a"},{"id":"a","name":"A"}]`)]).toEqual([{}, {}, [], [], [{ id: "a", name: "A" }]])
})

it("Clock je Gerät, auch mit neuer ID nach dem Anstecken", () => {
  setClock({ id: "1", name: "Drum" }, true)
  expect([hasClock({ id: "2", name: "Drum" }), hasClock({ id: "2", name: "Synth" }), parseClocks(localStorage.getItem("tonstudio-midi-clock")!)]).toEqual([true, false, [{ id: "1", name: "Drum" }]])
  setClock({ id: "2", name: "Drum" }, false)
  expect(useSinks.getState().clocks).toEqual([])
})
