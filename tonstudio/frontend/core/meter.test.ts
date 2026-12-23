import { describe, expect, it } from "vitest"
import { beatsBetween, countInBeats, type Beat } from "./meter"

const MAP = [{ tick: 0, num: 4, den: 4 }, { tick: 1920, num: 3, den: 4 }, { tick: 3360, num: 6, den: 8 }]
/** Betonte Zählzeiten mit Ausrufezeichen */
const text = (beats: Beat[]) => beats.map((b) => `${b.tick}${b.accent ? "!" : ""}`).join(" ")

describe("Zählzeiten", () => {
  it("folgt den Taktwechseln, die Eins ist betont", () => {
    expect(text(beatsBetween(MAP, 0, 5000)))
      .toBe("0! 480 960 1440 1920! 2400 2880 3360! 3600 3840 4080 4320 4560 4800!")
  })
  it("ein Taktwechsel mitten im Takt beginnt einen neuen Takt", () => {
    expect(text(beatsBetween([{ tick: 0, num: 4, den: 4 }, { tick: 700, num: 2, den: 4 }], 0, 1700))).toBe("0! 480 700! 1180 1660!")
    // Das Stück endet vor der nächsten alten Zählzeit (960), aber hinter dem Wechsel
    expect(text(beatsBetween([{ tick: 0, num: 4, den: 4 }, { tick: 700, num: 2, den: 4 }], 600, 800))).toBe("700!")
  })
  it("aneinandergrenzende Stücke verlieren und verdoppeln nichts, auch bei Rundungsfehlern", () => {
    const pieces = [0, 480 - 1e-9, 960 + 1e-9, 1920 - 1e-9, 1920 + 3, 3360 + 1e-9, 5000]
    const got = pieces.slice(1).flatMap((to, i) => beatsBetween(MAP, pieces[i], to))
    expect(got).toEqual(beatsBetween(MAP, 0, 5000))
  })
  it("ohne Karte 4/4", () => {
    expect(text(beatsBetween([], 1400, 2400))).toBe("1440 1920!")
  })
})

describe("Vorzählen", () => {
  it.each([
    [0, 1, 1920, "-1920! -1440 -960 -480"],
    [960, 1, 1920, "-960 -480 0! 480"],               // Start auf der Drei: 3 4 1 2
    [1920, 2, 2880, "-960! -480 0 480! 960 1440"],    // im neuen 3/4-Takt
    [3360, 1, 1440, "1920! 2160 2400 2640 2880 3120"],
  ])("ab Tick %i, %i Takte", (tick, bars, ticks, expected) => {
    const { beats, length } = countInBeats(MAP, tick, bars)
    expect(length).toBe(ticks)
    expect(text(beats)).toBe(expected)
  })
  it("zwischen zwei Zählzeiten bleibt es auf dem Raster, mit Rundungsfehler bleibt die Anzahl", () => {
    expect(text(countInBeats(MAP, 600, 1).beats)).toBe("-960 -480 0! 480")
    expect(text(countInBeats(MAP, 1920 - 1e-9, 1).beats)).toBe("480! 960 1440")
    expect(countInBeats(MAP, 0, 0)).toEqual({ beats: [], length: 0 })
  })
})
