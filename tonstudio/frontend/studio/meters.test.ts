import { expect, it, vi } from "vitest"

vi.mock("./player", () => ({ level: () => 0 }))
import { fallTo, meterHeight } from "./meters"

it("rechnet den Pegel in dB um und bleibt zwischen 0 und 1", () => {
  expect([0, NaN, 0.0001, 100].map(meterHeight)).toEqual([0, 0, 0, 1])
  expect(meterHeight(1)).toBeCloseTo(0.9)
  expect(meterHeight(10 ** (-24 / 20))).toBeCloseTo(0.5)
})
it("steigt sofort und fällt langsam, nie unter 0", () => {
  expect(fallTo(0.2, 0.9, 0.016)).toBe(0.9)
  expect(fallTo(0.9, 0.1, 0.1)).toBeCloseTo(0.74)
  expect(fallTo(0.1, 0, 1)).toBe(0)
})
