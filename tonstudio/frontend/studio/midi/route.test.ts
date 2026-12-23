import { afterEach, beforeEach, expect, it, vi } from "vitest"

const memory = vi.hoisted(() => new Map<string, string>())
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../memory", () => ({ recall: (k: string) => memory.get(k) ?? "", remember: (k: string, v: string) => { memory.set(k, v) } }))

import type { Song } from "../../types"
import type { PlayEvent } from "../record/playEvents"
import { useStudio } from "../store"
import { connect, disconnect, useMidi } from "./access"
import { audioTime } from "./clock"
import { FakeAccess, fakeBrowser, FakeInput } from "./fakeMidi.test.helper"
import { listen } from "./route"
import { chooseSource, chosenDevice, EVERYTHING, parseSources, sourceOf } from "./sources"

const lied = (id: string, ...tracks: string[]) => ({ id, tracks: tracks.map((t) => ({ id: t, kind: "midi", parts: [] })), patterns: {} }) as unknown as Song
let a: FakeInput, b: FakeInput, access: FakeAccess
let stops: (() => void)[] = []
/** Kurzform: „an 60 100 @1.5“ */
const short = (e: PlayEvent) => (e.type === "on" ? `an ${e.pitch} ${e.velocity}` : e.type === "off" ? `aus ${e.pitch}`
  : e.type === "cc" ? `cc ${e.controller} ${e.value}` : `rad ${e.value}`)
function hoere(trackId: string) {
  const got: PlayEvent[] = []
  const stop = listen({ trackId, clock: (ms) => ms / 1000, play: (e) => { got.push(e) } })
  stops.push(stop)
  return { got, stop, take: () => got.splice(0).map(short) }
}

beforeEach(async () => {
  memory.clear()
  useStudio.setState({ song: null })
  useStudio.setState({ song: lied("s", "x", "y") })
  a = new FakeInput("a", "Klavier")
  b = new FakeInput("b", "Pads")
  access = new FakeAccess(a, b)
  fakeBrowser(access)
  await connect()
})
afterEach(() => {
  for (const stop of stops) stop()
  stops = []
  disconnect()
  vi.unstubAllGlobals()
})

it("ohne Auswahl kommt alles an, mit der umgerechneten Uhrzeit des Geräts", () => {
  const { got } = hoere("x")
  a.send([0x90, 60, 100], 1500)
  b.send([0x85, 60, 0, 0xe3, 0, 64], 1600)          // nie gedrückt: kein Loslassen
  a.send([60, 0], 1750)                             // laufender Status über Pakete
  expect(got).toEqual([{ type: "on", pitch: 60, velocity: 100, time: 1.5 }, { type: "bend", value: 8192, time: 1.6 }, { type: "off", pitch: 60, time: 1.75 }])
})

it("mit der echten Uhr liegt ein spät zugestellter Ton dort, wo er gespielt wurde", () => {
  const ctx = { state: "running" as const, currentTime: 10, baseLatency: 0.01, getOutputTimestamp: () => ({ contextTime: 9.97, performanceTime: performance.now() }) }
  const got: PlayEvent[] = []
  stops.push(listen({ trackId: "x", clock: (stamp) => audioTime(ctx, stamp), play: (e) => { got.push(e) } }))
  a.send([0x90, 60, 100], performance.now() - 40)
  expect(got[0].time).toBeCloseTo(9.93, 2)
})

it("Gerät und Kanal je Spur, gemerkt je Song", () => {
  const x = hoere("x"), y = hoere("y")
  chooseSource("x", { device: useMidi.getState().devices[0] })
  chooseSource("y", { channel: 10 })
  a.send([0x90, 60, 100])
  b.send([0x99, 36, 100])
  b.send([0x90, 37, 100])
  expect([x.take(), y.take()]).toEqual([["an 60 100"], ["an 36 100"]])
  useStudio.setState({ song: lied("t", "x") })
  expect(sourceOf("x")).toEqual(EVERYTHING)
  useStudio.setState({ song: lied("s", "x", "y") })
  expect([sourceOf("x"), sourceOf("y")]).toEqual([{ device: { id: "a", name: "Klavier" }, channel: 0 }, { device: null, channel: 10 }])
})

it("Abstecken mitten im Ton beendet nur die Noten dieses Geräts, auch Pedal und Tonhöhenrad", () => {
  const { take } = hoere("x")
  a.send([0x90, 60, 100, 64, 100, 0xb0, 64, 127, 0xe0, 0, 100])
  b.send([0x90, 36, 100])
  take()
  access.unplug(a)
  expect(take()).toEqual(["aus 60", "aus 64", "cc 64 0", "rad 8192"])
  access.plug(a)
  a.send([0x90, 60, 90, 60, 0])
  b.send([0x80, 36, 0])
  expect(take()).toEqual(["an 60 90", "aus 60", "aus 36"])
})

it("halten zwei Geräte denselben Ton, endet er erst mit dem letzten", () => {
  const { take } = hoere("x")
  a.send([0x90, 60, 100])
  b.send([0x90, 60, 90])
  a.send([0x80, 60, 0])
  expect(take()).toEqual(["an 60 100", "an 60 90"])
  access.unplug(b)
  expect(take()).toEqual(["aus 60"])
})

it("„Alle Noten aus“, andere Auswahl, Ausschalten und Aufhören lassen los", () => {
  const { take, stop } = hoere("x"), press = () => { a.send([0x90, 60, 100, 62, 100]); take() }
  press()
  a.send([0xb0, 123, 0])
  expect(take()).toEqual(["aus 60", "aus 62"])
  press()
  chooseSource("y", { channel: 3 })
  expect(take()).toEqual([])
  chooseSource("x", { channel: 3 })
  expect(take()).toEqual(["aus 60", "aus 62"])
  chooseSource("x", { channel: 0 })
  press()
  stop()
  expect(take()).toEqual(["aus 60", "aus 62"])
  a.send([0x90, 60, 100])
  expect(take()).toEqual([])
  const other = hoere("x")
  a.send([0x90, 60, 100])
  disconnect()
  expect(other.take()).toEqual(["an 60 100", "aus 60"])
})

it("ein gewähltes Gerät mit neuer ID wird am eindeutigen Namen erkannt", () => {
  const source = { device: { id: "alt", name: "Klavier" }, channel: 0 }
  expect(chosenDevice(source, [{ id: "neu", name: "Klavier" }])?.id).toBe("neu")
  expect(chosenDevice(source, [{ id: "neu", name: "Klavier" }, { id: "neu2", name: "Klavier" }])).toBeUndefined()
  expect(chosenDevice(source, [{ id: "neu", name: "Klavier" }, { id: "alt", name: "Klavier" }])?.id).toBe("alt")
})

it("unlesbar Gemerktes und unmögliche Kanäle gelten nicht", () => {
  expect(parseSources("{kaputt")).toEqual({})
  expect(parseSources('{"x":{"device":null,"channel":17},"y":{"device":{"id":1},"channel":1},"z":null,"w":{"device":null,"channel":2}}')).toEqual({ w: { device: null, channel: 2 } })
  chooseSource("x", { channel: 17 })
  chooseSource("weg", { channel: 1 })
  expect([sourceOf("x"), sourceOf("weg")]).toEqual([EVERYTHING, EVERYTHING])
})
