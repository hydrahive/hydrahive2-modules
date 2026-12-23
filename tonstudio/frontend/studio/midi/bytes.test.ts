import { expect, it } from "vitest"
import type { Instrument } from "../../types"
import { allOff, eventBytes, noteOff, noteOn, resetBytes, songPosition } from "./bytes"
import { PageClock } from "./clock"

const piano: Instrument = { soundfont: "builtin", bank: 129, program: 5, drums: false, drum_map: "gm" }

it("Noten, Regler, Tonhöhenrad, Programm und Druck auf ihrem Kanal", () => {
  expect([noteOn(1, 60, 100), noteOff(16, 60), allOff(2)]).toEqual([[0x90, 60, 100], [0x8f, 60, 0], [0xb1, 123, 0, 0xb1, 64, 0]])
  expect(eventBytes(10, [0, "cc", 1, 64])).toEqual([0xb9, 1, 64])
  expect([0, 8192, 16383].map((v) => eventBytes(1, [0, "bend", v]))).toEqual([[0xe0, 0, 0], [0xe0, 0, 64], [0xe0, 127, 127]])
  expect([eventBytes(3, [0, "program", 7]), eventBytes(3, [0, "pressure", 9])]).toEqual([[0xc2, 7], [0xd2, 9]])
})

it("ohne Instrument bleiben Bank und Programm weg, „Local Control“ immer", () => {
  expect([eventBytes(1, [0, "cc", 0, 1], false), eventBytes(1, [0, "cc", 32, 1], false), eventBytes(1, [0, "program", 1], false)]).toEqual([[], [], []])
  expect([eventBytes(1, [0, "cc", 7, 1], false), eventBytes(1, [0, "cc", 122, 0])]).toEqual([[0xb0, 7, 1], []])
})

it("Grundstellung: nur Verstelltes geht zurück, dann das Instrument", () => {
  expect(resetBytes(1, new Set([1, 64]), null)).toEqual([0xb0, 121, 0])
  expect(resetBytes(1, new Set([7, 74]), piano)).toEqual([0xb0, 121, 0, 0xb0, 7, 100, 0xb0, 74, 64, 0xb0, 0, 1, 0xb0, 32, 1, 0xc0, 5])
  expect(resetBytes(1, new Set([101]), null).slice(3, 15)).toEqual([0xb0, 101, 0, 0xb0, 100, 0, 0xb0, 6, 2, 0xb0, 38, 0])
})

it("Song-Position mit 14 Bit", () => {
  expect([0, 127, 128, 20000].map(songPosition)).toEqual([[0xf2, 0, 0], [0xf2, 127, 0], [0xf2, 0, 1], [0xf2, 127, 127]])
})

it("Uhr zur Seite: Ausreißer wackeln nicht mit, ein echter Sprung gilt sofort, im Stillstand wird nicht gemessen", () => {
  const ctx = { currentTime: 1, state: "running" as AudioContextState, baseLatency: 0, outputLatency: 0.02 }
  const clock = new PageClock(ctx)
  clock.sample(5000)          // 1 s ist 20 ms später zu hören
  expect(clock.stamp(1)).toBeCloseTo(5020, 6)
  for (const late of [3, 0, 0, 25, 0]) clock.sample(5000 + late)
  expect(clock.stamp(2)).toBeCloseTo(6020, 6)
  ctx.state = "suspended"
  clock.sample(9000)
  expect(clock.stamp(1)).toBeCloseTo(5020, 6)
  ctx.state = "running"
  clock.sample(9000)
  expect(clock.stamp(1)).toBeCloseTo(9020, 6)
})
