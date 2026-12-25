import { describe, expect, it } from "vitest"
import { scoreBars } from "./bars"
import { lineAt, songAt, spotAt, tidyStops, type PageLayout } from "./layout"

// 4/4 von 0 bis 1920, dann ein durch den Wechsel auf 3/4 verkürzter Takt (1920 bis 2890, geschrieben 960), dann 3/4 mit Triolen
const { bars } = scoreBars([{ tick: 0, num: 4, den: 4 }, { tick: 2890, num: 3, den: 4 }], 4000)
const page: PageLayout = {
  lines: [{ top: 40, bottom: 80 }, { top: 140, bottom: 180 }],
  bars: [
    { line: 0, left: 10, right: 300, stops: [{ at: 0, x: 60 }, { at: 480, x: 100 }, { at: 960, x: 200 }] },
    { line: 0, left: 300, right: 400, stops: [{ at: 0, x: 320 }] },
    { line: 1, left: 10, right: 400, stops: [{ at: 0, x: 50 }, { at: 160, x: 80 }, { at: 320, x: 110 }, { at: 480, x: 140 }] },
  ],
}

describe("Songstelle und Stelle auf dem Papier", () => {
  it("Takte liegen wie erwartet", () => { expect(bars.map((b) => [b.start, b.end, b.length])).toEqual([[0, 1920, 1920], [1920, 2890, 960], [2890, 4330, 1440]]) })
  it("auf dem Anschlag genau, dazwischen gleichmäßig, am Ende bis zum Taktstrich", () => {
    expect([0, 480, 720, 960, 1440].map((t) => spotAt(page, bars, 0, t))).toEqual([60, 100, 150, 200, 250].map((x) => ({ line: 0, x })))
  })
  it("Zeilen- und Taktwechsel, Triolen, verkürzter Takt wartet am Taktstrich", () => {
    expect([1920, 2400, 2880, 2889].map((t) => spotAt(page, bars, 0, t)!.x)).toEqual([320, 360, 400, 400])
    expect([2890, 2890 + 160, 2890 + 240].map((t) => spotAt(page, bars, 0, t))).toEqual([50, 80, 95].map((x) => ({ line: 1, x })))
  })
  it("anderes Blatt: null", () => { expect(spotAt({ ...page, bars: page.bars.slice(1) }, bars, 1, 0)).toBeNull(); expect(spotAt({ ...page, bars: page.bars.slice(0, 1) }, bars, 0, 2000)).toBeNull() })
  it("hin und zurück ergibt dieselbe Stelle", () => {
    for (let tick = 0; tick < 4300; tick += 37) {
      if (tick >= 2880 && tick < 2890) continue
      const { line, x } = spotAt(page, bars, 0, tick)!
      expect(songAt(page, bars, 0, x, page.lines[line].top + 5)).toBeCloseTo(tick, 6)
    }
  })
  it("Klick: Zeile nach Höhe, vor dem ersten Anschlag der Taktanfang, neben dem Anschlag der Anschlag, hinter dem Ende noch dieser Takt", () => {
    expect([0, 60, 105, 115, 999].map((y) => lineAt(page, y))).toEqual([0, 0, 0, 1, 1])
    expect([songAt(page, bars, 0, 0, 60), songAt(page, bars, 0, 305, 60), songAt(page, bars, 0, 104, 60, 6), songAt(page, bars, 0, 95, 60, 6)]).toEqual([0, 1920, 480, 480])
    expect(songAt(page, bars, 0, 900, 60)).toBe(2879); expect(songAt(page, bars, 0, 900, 160)).toBe(4329)
  })
  it("räumt auf: gleiche Stelle nur einmal, nie rückwärts, immer ein Anfang", () => {
    expect(tidyStops([{ at: 480, x: 90 }, { at: 0, x: 52 }, { at: 0, x: 50 }, { at: 240, x: 95 }], 30, 200)).toEqual([{ at: 0, x: 50 }, { at: 240, x: 95 }, { at: 480, x: 95 }])
    expect(tidyStops([], 30, 200)).toEqual([{ at: 0, x: 30 }])
  })
})
