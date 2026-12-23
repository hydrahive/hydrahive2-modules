import { describe, expect, it } from "vitest"
import { barAt, barBefore } from "./bars"

/** 4/4, ab Takt 2 3/4, ab Takt 4 6/8 */
const MAP = [{ tick: 0, num: 4, den: 4 }, { tick: 1920, num: 3, den: 4 }, { tick: 4800, num: 6, den: 8 }]
const text = (tick: number, map = MAP) => { const p = barAt(map, tick); return `${p.bar}.${p.beat}.${p.tick}` }

describe("Takt.Schlag.Tick", () => {
  it.each([
    [0, "1.1.0"], [479, "1.1.479"], [480, "1.2.0"], [1919.5, "1.4.479"], [1920, "2.1.0"], [3360, "3.1.0"],
    [4800, "4.1.0"], [5040, "4.2.0"], [6240, "5.1.0"], [-3, "1.1.0"],
  ])("Tick %d ist %s", (tick, soll) => expect(text(tick)).toBe(soll))
  it("Rundungsfehler knapp vor dem Schlag zählt als Schlag", () => expect(text(1920 - 1e-8)).toBe("2.1.0"))
  it("Taktwechsel mitten im Takt beginnt einen neuen", () => {
    const map = [{ tick: 0, num: 4, den: 4 }, { tick: 2400, num: 2, den: 4 }]
    expect([text(2399, map), text(2400, map)]).toEqual(["2.1.479", "3.1.0"])
    expect(barAt(map, 2000).next).toBe(2400)
  })
  it("ohne Karte 4/4", () => expect(barAt([], 2000)).toMatchObject({ bar: 2, start: 1920, next: 3840, signature: { num: 4, den: 4 } }))
})

describe("ein Takt zurück", () => {
  it("erst an den Anfang des Takts, von dort in den davor", () => {
    expect([barBefore(MAP, 2500), barBefore(MAP, 1920), barBefore(MAP, 300), barBefore(MAP, 0)]).toEqual([1920, 0, 0, 0])
  })
  it("im Lauf mit Spielraum, sonst käme man nie über den Taktstrich zurück", () => {
    expect([barBefore(MAP, 3700, 480), barBefore(MAP, 3900, 480)]).toEqual([1920, 3360])
  })
})
