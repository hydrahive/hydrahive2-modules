import { describe, expect, it } from "vitest"
import { DYNAMICS } from "../../edit/dynamicsModel"
import { RANGES } from "../../edit/effectModel"
import { dialOf, fieldText, PLACES, type FieldName, type FieldRange } from "./fxFields"

const all = Object.values({ ...RANGES, ...DYNAMICS }).flatMap((part) => Object.entries(part) as [FieldName, FieldRange][])

describe("Regler der Effekte", () => {
  it("jeder Wert: Anfang, Ende und Grundwert kommen genau heraus", () => {
    expect(all.length).toBeGreaterThan(25)
    for (const [name, range] of all) {
      const dial = dialOf(name, range)
      expect([dial.value(dial.min), dial.value(dial.max)], name).toEqual([range[0], range[1]])
      expect(dial.value(dial.place(range[2])), name).toBe(range[2])
    }
  })
  it("jede Pfeiltaste ändert den Wert, keine bleibt hängen", () => {
    for (const [name, range] of all) {
      const dial = dialOf(name, range)
      if (dial.max !== PLACES) continue
      for (let place = 0; place < PLACES; place++) {
        // So rechnet der Browser: Er rückt die Stelle aufs Raster und geht einen Schritt weiter.
        expect(Math.round(dial.place(dial.value(place))), `${name} ${place}`).toBe(place)
        expect(dial.value(place + 1), `${name} ${place}`).toBeGreaterThan(dial.value(place))
      }
    }
  })
  it("Frequenzen laufen logarithmisch: In der Mitte liegt das geometrische Mittel", () => {
    expect(dialOf("freq", RANGES.filter.freq).value(PLACES / 2)).toBe(632)
    expect(dialOf("release_ms", RANGES.compressor.release_ms).value(PLACES / 2)).toBe(100)
  })
  it("Werte stehen mit Einheit da", () => {
    const de = (name: FieldName, value: number, off?: string) => fieldText(name, value, "de", off)
    expect([de("freq", 90), de("freq", 3500), de("freq", 12400), de("rate_hz", 0.4)]).toEqual(["90 Hz", "3,5 kHz", "12,4 kHz", "0,4 Hz"])
    expect([de("gain_db", 4), de("gain_db", -2.5), de("gain_db", 0), de("gain_db", -60, "aus")]).toEqual(["+4 dB", "-2,5 dB", "0 dB", "aus"])
    expect([de("amount_db", 12), de("ceiling_db", -1)]).toEqual(["12 dB", "-1 dB"])
    expect([de("mix", 0.35), de("ratio", 4), de("q", 0.71), de("length_s", 2.4), de("attack_ms", 0)]).toEqual(["35 %", "4 : 1", "0,71", "2,4 s", "0 ms"])
    expect(fieldText("freq", 3500, "en")).toBe("3.5 kHz")
  })
})
