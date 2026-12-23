import { afterEach, beforeEach, expect, it, vi } from "vitest"

const memory = vi.hoisted(() => new Map<string, string>())
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../player", () => ({}))
vi.mock("../memory", () => ({ recall: (k: string) => memory.get(k) ?? "", remember: (k: string, v: string) => { memory.set(k, v) } }))

import type { Song } from "../../types"
import type { PlayEvent } from "../record/playEvents"
import { useStudio } from "../store"
import { connect, disconnect } from "./access"
import { FakeAccess, fakeBrowser, FakeInput } from "./fakeMidi.test.helper"
import { knobGain, knobPan } from "./knobs"
import { forgetKnob, learn, parseKnobs, useLearn } from "./learn"
import { listen } from "./route"

const lied = (id: string) => ({ id, patterns: {}, tracks: ["x", "y"].map((t) => ({ id: t, kind: "midi", parts: [], gain_db: 0, pan: 0 })) }) as unknown as Song
const track = (i = 0) => useStudio.getState().song!.tracks[i]
let a: FakeInput, b: FakeInput, got: PlayEvent[], stop: () => void

beforeEach(async () => {
  vi.useFakeTimers()
  memory.clear()
  useLearn.setState({ knobs: [], learning: null })
  useStudio.setState({ song: lied("s"), past: [], future: [] })
  a = new FakeInput("a", "Klavier")
  b = new FakeInput("b", "Pads")
  fakeBrowser(new FakeAccess(a, b))
  await connect()
  got = []
  stop = listen({ trackId: "x", clock: () => 1, play: (e) => { got.push(e) } })
})
afterEach(() => {
  stop()
  disconnect()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it("der nächste bewegte Regler ist gelernt und gemerkt, Noten lernt niemand", () => {
  learn({ kind: "gain" })
  a.send([0x90, 60, 100, 0xb2, 21, 5])
  expect([got.length, useLearn.getState().learning]).toEqual([1, null])
  expect(parseKnobs(memory.get("midi-learn")!)).toEqual([{ device: "Klavier", channel: 3, controller: 21, target: { kind: "gain" } }])
})

it("Lautstärke und Panorama bewegen nur die Spur, die zuhört, eine Drehung ist ein Schritt", () => {
  for (const [kind, cc] of [["gain", 21], ["pan", 22]] as const) { learn({ kind }); a.send([0xb0, cc, 1]) }
  for (const value of [90, 70, 50]) { a.send([0xb0, 21, value]); vi.advanceTimersByTime(20) }
  expect([track().gain_db, track(1).gain_db, useStudio.getState().past.length]).toEqual([-12, 0, 1])
  vi.advanceTimersByTime(1500)
  a.send([0xb0, 21, 100, 21, 0, 22, 0])
  vi.advanceTimersByTime(20)
  expect([track().gain_db, track().pan, useStudio.getState().past.length, got]).toEqual([-60, -1, 3, []])
  useStudio.getState().undo()
  useStudio.getState().undo()
  expect([track().gain_db, track().pan]).toEqual([-12, 0])
})

it("ein anderer Song bekommt den wartenden Wert nicht", () => {
  learn({ kind: "gain" })
  a.send([0xb0, 21, 1])
  a.send([0xb0, 21, 50])
  useStudio.setState({ song: lied("t") })
  vi.advanceTimersByTime(20)
  expect(track().gain_db).toBe(0)
})

it("ein Regler wird zu einem anderen der Aufnahme, nur an diesem Gerät", () => {
  learn({ kind: "cc", controller: 74 })
  a.send([0xb0, 21, 1])
  a.send([0xb0, 21, 40, 22, 41])
  b.send([0xb0, 21, 42])
  expect(got.map((e) => e.type === "cc" && [e.controller, e.value])).toEqual([[74, 40], [22, 41], [21, 42]])
})

it("je Gerät ein Regler je Ziel, Abbrechen und Vergessen", () => {
  const device = { gain: () => useLearn.getState().knobs.map((k) => `${k.device} ${k.controller} ${k.target.kind}`) }
  for (const [port, cc] of [[a, 21], [b, 21], [a, 22]] as const) { learn({ kind: "gain" }); port.send([0xb0, cc, 1]) }
  expect(device.gain()).toEqual(["Pads 21 gain", "Klavier 22 gain"])
  learn({ kind: "pan" })
  a.send([0xb0, 22, 1])
  expect(device.gain()).toEqual(["Pads 21 gain", "Klavier 22 pan"])
  learn({ kind: "gain" })
  learn(null)
  a.send([0xb0, 30, 1])
  forgetKnob(useLearn.getState().knobs[0])
  expect([device.gain(), parseKnobs(memory.get("midi-learn")!).length]).toEqual([["Klavier 22 pan"], 1])
})

it("Kurven und unlesbar Gemerktes", () => {
  expect([0, 50, 100, 127].map((v) => Math.round(knobGain(v) * 10) / 10)).toEqual([-60, -12, 0, 4.2])
  expect([0, 32, 64, 127].map(knobPan)).toEqual([-1, -0.5, 0, 1])
  expect([parseKnobs("{x"), parseKnobs("{}"), parseKnobs('[null,{"device":"a","channel":17,"controller":1,"target":{"kind":"gain"}},{"device":"a","channel":1,"controller":1,"target":{"kind":"cc","controller":120}}]')]).toEqual([[], [], []])
})
