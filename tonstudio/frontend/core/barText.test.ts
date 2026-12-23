import { describe, expect, it } from "vitest"
import { lengthText, parseLength, parsePlace, placeText } from "./barText"

/** Zwei Takte 4/4, dann 3/4, ab Tick 6720 (mitten im Takt) 6/8 */
const karte = [{ tick: 0, num: 4, den: 4 }, { tick: 3840, num: 3, den: 4 }, { tick: 6000, num: 6, den: 8 }]
const vier = { num: 4, den: 4 }

describe("Songstelle als Text", () => {
  it("hin und zurück, auch über Taktwechsel und angeschnittene Takte", () => {
    for (let tick = 0; tick < 12_000; tick += 37) expect(parsePlace(karte, placeText(karte, tick))).toBe(tick)
    expect([0, 480, 3840, 6000, 6240].map((t) => placeText(karte, t))).toEqual(["1.1.000", "1.2.000", "3.1.000", "5.1.000", "5.2.000"])
  })
  it("kurze Schreibweisen und andere Trennzeichen", () => {
    expect(["2", "2.3", "2,3,10", " 2:3:10 ", "2 3 10"].map((x) => parsePlace([], x))).toEqual([1920, 2880, 2890, 2890, 2890])
  })
  it("was es nicht gibt, ist keine Stelle", () => {
    expect(["", "x", "0", "1.0", "1.5", "1.1.480", "-1", "1.1.1.1", "4.3"].map((x) => parsePlace(karte, x))).toEqual(Array(9).fill(null))
  })
})

describe("Länge als Text", () => {
  it("hin und zurück", () => {
    for (const takt of [vier, { num: 7, den: 8 }]) for (let n = 0; n < 9000; n += 41) expect(parseLength(takt, lengthText(takt, n))).toBe(n)
    expect([lengthText(vier, 1920), lengthText(vier, 490), parseLength(vier, "2"), parseLength(vier, "0.6"), parseLength(vier, "eins")])
      .toEqual(["1.0.000", "0.1.010", 3840, 2880, null])
  })
})
