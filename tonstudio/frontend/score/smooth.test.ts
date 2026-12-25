import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import { barIndex, isCompound, MAX_BARS, scoreBars, SMALLEST } from "./bars"
import { SMOOTH_GRIDS, smoothNotes, type ScoreNote, type SmoothGrid } from "./smooth"

const VIER = [{ tick: 0, num: 4, den: 4 }]
const takte = (map = VIER, end = 7680) => scoreBars(map, end).bars
const glatt = (noten: [start: number, end: number, pitch?: number][], grid: SmoothGrid, map = VIER) =>
  smoothNotes(noten.map(([start, end, pitch = 60]) => ({ start, end, pitch })), takte(map), grid).map((n) => [n.start, n.end, n.pitch])

describe("Takte", () => {
  it("Taktwechsel, auch mitten im Takt: Im Song bleibt die Stelle, geschrieben wird ein Vielfaches des 32stels", () => {
    const bars = takte([{ tick: 0, num: 4, den: 4 }, { tick: 2503, num: 3, den: 4 }], 4000)
    expect(bars.map((b) => [b.number, b.start, b.end, b.at, b.length, b.num, b.short])).toEqual([[1, 0, 1920, 0, 1920, 4, false], [2, 1920, 2503, 1920, 540, 4, true], [3, 2503, 3943, 2460, 1440, 3, false], [4, 3943, 5383, 3900, 1440, 3, false]])
    expect([barIndex(bars, 2502), barIndex(bars, 2503), barIndex(bars, 2459, "at"), barIndex(bars, 1e9)]).toEqual([1, 2, 1, 3])
    expect(takte([{ tick: 0, num: 4, den: 4 }, { tick: 7, num: 4, den: 4 }], 8)[0].length).toBe(SMALLEST)
  })
  it("mindestens einer, höchstens so viele wie erlaubt", () => {
    expect(scoreBars(VIER, 0).bars).toHaveLength(1)
    const viele = scoreBars(VIER, 1e9); expect([viele.bars.length, viele.cut]).toEqual([MAX_BARS, true])
    expect([[6, 8], [9, 8], [3, 8], [3, 4], [6, 4], [12, 16]].map(([num, den]) => isCompound({ num, den }))).toEqual([true, true, false, false, false, true])
  })
})

describe("Glätten (N2)", () => {
  it("rundet Anfang und Länge, gerade und triolisch", () => {
    expect(glatt([[7, 236], [251, 470, 62]], "1/8")).toEqual([[0, 240, 60], [240, 480, 62]])
    expect(glatt([[5, 150], [170, 330, 62], [311, 480, 64]], "1/8t")).toEqual([[0, 160, 60], [160, 320, 62], [320, 480, 64]])
    expect(glatt([[1900, 2050]], "1/4")).toEqual([[1920, 2400, 60]])
  })
  it("mindestens ein Rasterschritt, das Raster zählt ab dem Taktstrich", () => {
    expect(glatt([[0, 3], [600, 601, 62]], "1/4")).toEqual([[0, 480, 60], [480, 960, 62]])
    // 7/8: Der letzte Schritt vor dem Taktstrich ist kürzer.
    expect(glatt([[1450, 1500], [1590, 1600, 62]], "1/4", [{ tick: 0, num: 7, den: 8 }])).toEqual([[1440, 1680, 60], [1680, 2160, 62]])
  })
  it("kleine Lücken und Überlappungen fallen weg, gewollte bleiben", () => {
    expect(glatt([[0, 400], [480, 960, 62]], "1/16")).toEqual([[0, 480, 60], [480, 960, 62]])
    expect(glatt([[0, 600], [480, 960, 62]], "1/16")).toEqual([[0, 480, 60], [480, 960, 62]])
    expect(glatt([[0, 120], [240, 480, 62]], "1/16")[0]).toEqual([0, 120, 60])
    expect(glatt([[0, 1920], [480, 960, 62]], "1/16")[0]).toEqual([0, 1920, 60])
  })
  it("derselbe Ton zweimal: Der spätere beendet den früheren, zugleich bleibt der längere", () => {
    expect(glatt([[0, 900], [480, 700], [470, 960]], "1/8")).toEqual([[0, 480, 60], [480, 960, 60]])
  })
  it("ändert keine einzige Note, die hineingeht", () => {
    const random = seededRandom(4), noten = Array.from({ length: 500 }, (): ScoreNote => { const start = Math.floor(random() * 7000); return Object.freeze({ start, end: start + 1 + Math.floor(random() * 900), pitch: 40 + Math.floor(random() * 40) }) })
    Object.freeze(noten)
    const davor = JSON.stringify(noten), bars = takte()
    for (const [grid, step] of Object.entries(SMOOTH_GRIDS) as [SmoothGrid, number][]) {
      for (const n of smoothNotes(noten, bars, grid)) {
        expect([n.start, n.end].every((t) => { const b = bars[barIndex(bars, t)]; return (t - b.start) % step === 0 || t === bars[bars.length - 1].end })).toBe(true)
        expect(n.end).toBeGreaterThan(n.start)
      }
    }
    expect(JSON.stringify(noten)).toBe(davor)
  })
})
