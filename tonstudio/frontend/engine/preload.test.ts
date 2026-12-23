import { expect, it } from "vitest"
import type { FlatEvent } from "../core/flatten"
import type { MidiEvent } from "../types"
import { keysOf } from "./preload"

const on = (pitch: number, velocity = 100): FlatEvent => ({ time: 0, type: "on", pitch, velocity })
const ev = (...rest: (string | number)[]): FlatEvent => ({ time: 0, type: "event", event: [0, ...rest] as unknown as MidiEvent })
const start = { msb: 20, lsb: 0, program: 5, drums: false }
const kurz = (events: FlatEvent[], patch = start) =>
  keysOf(events, patch, 20).map((k) => [k.patch.msb, k.patch.program, k.pitch, [...k.velocities]])

it("fasst gleiche Tasten zusammen und folgt Instrument und Bank", () => {
  expect(kurz([on(60), on(60, 50), on(60), ev("cc", 0, 8), on(62), ev("program", 9), on(60)]))
    .toEqual([[20, 5, 60, [100, 50]], [20, 5, 62, [100]], [28, 9, 60, [100]]])
})
it("rechnet die Verschiebung per Regler ein, außer beim Schlagzeug", () => {
  const events = [ev("cc", 101, 0), ev("cc", 100, 2), ev("cc", 6, 69), on(60), on(125)]
  expect(kurz(events).map((k) => k[2])).toEqual([65])
  expect(kurz(events, { ...start, drums: true }).map((k) => k[2])).toEqual([60, 125])
})
