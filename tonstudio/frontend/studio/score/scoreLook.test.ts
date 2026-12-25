import { describe, expect, it } from "vitest"
import { lookText, parseLook, parseTonality, tonalityText } from "./scoreLook"

describe("Gemerkte Ansicht des Notenblatts", () => {
  it("kommt so zurück, wie sie gemerkt wurde", () => {
    for (const look of [{ whole: true, grid: "1/8t", zoom: 125 }, { whole: false, grid: null, zoom: 50 }] as const) expect(parseLook(lookText(look))).toEqual(look)
    for (let fifths = -7; fifths <= 7; fifths++) for (const minor of [true, false]) expect(parseTonality(tonalityText({ fifths, minor }))).toEqual({ fifths, minor })
  })
  it("Unsinn im Speicher führt zum Anfangswert", () => {
    for (const text of ["", "quatsch", "track 1/7 9999"]) expect(parseLook(text)).toEqual({ whole: false, grid: null, zoom: 80 })
    for (const text of ["", "8", "-9m", "0x"]) expect(parseTonality(text)).toBeNull()
  })
})
