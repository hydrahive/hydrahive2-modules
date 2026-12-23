import { expect, it } from "vitest"
import { audioTime } from "./clock"

const stamped = (contextTime: number, performanceTime: number) => ({ getOutputTimestamp: () => ({ contextTime, performanceTime }) })
const ctx = { state: "running" as const, currentTime: 10, baseLatency: 0.01, outputLatency: 0.03 }

it("rechnet über den Stempel der Ausgabe, auch für spät zugestellte Ereignisse", () => {
  const c = { ...ctx, ...stamped(9.95, 5000) }
  expect(audioTime(c, 5010, 5010)).toBeCloseTo(9.96)
  expect(audioTime(c, 4800, 5010)).toBeCloseTo(9.75)
})
it("gleichmäßig Gespieltes bleibt gleichmäßig, auch wenn `currentTime` springt", () => {
  const times = [0, 1, 2, 3].map((i) => audioTime({ ...ctx, currentTime: 10 + Math.floor(i * 0.7) * 0.02, ...stamped(9.95, 5000) }, 5000 + i * 10, 5000 + i * 10 + i))
  times.slice(1).forEach((t, i) => expect(t - times[i]).toBeCloseTo(0.01, 6))
})
it("Ersatzweg: kein Stempel, noch leer, veraltet oder voraus", () => {
  for (const c of [ctx, { ...ctx, ...stamped(0, 0) }, { ...ctx, ...stamped(2, 4990) }, { ...ctx, ...stamped(10.5, 5000) }]) {
    expect(audioTime(c, 4900, 5000)).toBeCloseTo(9.87)
  }
  expect(audioTime({ ...ctx, outputLatency: undefined }, 5000, 5000)).toBeCloseTo(9.99)
})
it("angehalten steht die Uhr, unbrauchbare Zeiten gelten als jetzt, nichts liegt vor dem Anfang", () => {
  expect(audioTime({ ...ctx, state: "suspended", ...stamped(9.95, 100) }, 4000, 5000)).toBe(10)
  for (const stamp of [0, -5, NaN, 9999]) expect(audioTime(ctx, stamp, 5000)).toBeCloseTo(9.97)
  expect(audioTime({ ...ctx, currentTime: 0.1 }, 1000, 5000)).toBe(0)
})
