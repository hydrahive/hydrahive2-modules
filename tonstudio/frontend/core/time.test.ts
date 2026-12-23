import { describe, expect, it } from "vitest"
import { secondsToTicks, ticksToSeconds } from "./time"

const MAP = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }, { tick: 1440, bpm: 240 }, { tick: 2400, bpm: 90 }]

describe("Zeitrechnung", () => {
  it("rechnet über drei Tempowechsel", () => {
    // 2 Viertel zu 0,5 s, 1 zu 1 s, 2 zu 0,25 s, danach 2/3 s je Viertel
    const expected: [number, number][] = [[0, 0], [480, 0.5], [960, 1], [1200, 1.5], [1440, 2], [2400, 2.5], [2880, 2.5 + 2 / 3]]
    for (const [tick, seconds] of expected) {
      expect(ticksToSeconds(MAP, tick)).toBeCloseTo(seconds, 9)
      expect(secondsToTicks(MAP, seconds)).toBeCloseTo(tick, 6)
    }
  })
  it("kommt hin und zurück beim selben Tick an", () => {
    for (let tick = 0; tick < 5000; tick += 37) expect(Math.round(secondsToTicks(MAP, ticksToSeconds(MAP, tick)))).toBe(tick)
  })
  it("nimmt ohne Karte 120 BPM", () => {
    expect(ticksToSeconds([], 960)).toBe(1)
  })
})
