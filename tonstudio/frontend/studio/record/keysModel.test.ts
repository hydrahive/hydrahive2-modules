import { describe, expect, it } from "vitest"
import { barAt, barStart } from "../../core/bars"
import { keyAt, keyCount, moveOctave, pianoKeysFrom, whiteCount } from "./keysModel"

describe("Klaviatur", () => {
  it("vier Oktaven von C bis C: 29 weiße, 20 schwarze, lückenlos nebeneinander", () => {
    const keys = pianoKeysFrom(48, 4)
    const white = keys.filter((k) => !k.black)
    expect([keys.length, white.length, whiteCount(4), keys[0].pitch, keys.at(-1)!.pitch]).toEqual([keyCount(4), 29, 29, 48, 96])
    expect(white.map((k) => k.left)).toEqual(white.map((_, i) => i))
    expect(keys.filter((k) => k.black).slice(0, 5).map((k) => k.pitch)).toEqual([49, 51, 54, 56, 58])
  })
  it("Stelle → Taste: oben zwischen zwei weißen die schwarze, unten die weiße, daneben der Rand", () => {
    const keys = pianoKeysFrom(48, 2)
    const at = (white: number, y: number) => keyAt(keys, 2, white / 15, y).pitch
    expect([at(1, 0.3), at(0.9, 0.8), at(1.1, 0.8), at(3, 0.3), at(2.9, 0.3)]).toEqual([49, 48, 50, 53, 52])
    expect([at(-3, 2), at(99, 0.9), keyAt(keys, 2, 0, 1).share, keyAt(keys, 2, 1 / 15, 0.31).share]).toEqual([48, 72, 1, 0.5])
  })
  it("Oktaven bleiben im MIDI-Bereich", () => {
    expect([moveOctave(48, 1, 4), moveOctave(0, -1, 4), moveOctave(72, 1, 4), moveOctave(60, 1, 4)]).toEqual([60, 0, 72, 72])
  })
})

it("Taktanfang zur Taktnummer ist die Umkehrung von barAt, auch nach Taktwechseln mitten im Takt", () => {
  const map = [{ tick: 0, num: 4, den: 4 }, { tick: 5000, num: 7, den: 8 }, { tick: 9200, num: 3, den: 4 }]
  for (let bar = 1; bar <= 12; bar++) {
    const start = barStart(map, bar)
    expect([barAt(map, start).bar, barAt(map, start).start]).toEqual([bar, start])
  }
  expect([barStart(map, 0), barStart(map, 2), barStart(map, 4)]).toEqual([0, 1920, 5000])
})
