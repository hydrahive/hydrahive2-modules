import { expect, it } from "vitest"
import type { Section } from "../types"
import { sectionAfter, sectionBefore, sectionStarts } from "./sections"

const s = (...starts: number[]) => starts.map((tick_start) => ({ tick_start, tick_end: tick_start + 1 }) as Section)
const starts = sectionStarts(s(3840, 960, 960, 1920, 9000), 9000)

it("sortiert, ohne Doppelte und nichts ab dem Songende", () => {
  expect(starts).toEqual([960, 1920, 3840])
  expect(sectionStarts([], 9000)).toEqual([])
})
it("zurück: erst an den Anfang des Abschnitts, dann davor, zuletzt an den Songanfang", () => {
  expect([5000, 3840, 1920 + 1e-7, 1000, 960, 0].map((t) => sectionBefore(starts, t))).toEqual([3840, 1920, 960, 960, 0, 0])
})
it("zurück im Lauf: kurz nach dem Anfang gilt es noch dem Abschnitt davor", () => {
  expect([2400, 2401].map((t) => sectionBefore(starts, t, 480))).toEqual([960, 1920])
})
it("vor: nächster Anfang, im letzten Abschnitt nichts", () => {
  expect([0, 960 - 1e-7, 960, 3839, 3840].map((t) => sectionAfter(starts, t))).toEqual([960, 1920, 1920, 3840, null])
})
