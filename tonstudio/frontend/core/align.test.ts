import { describe, expect, it } from "vitest"
import { measureOffset } from "./align"

const RATE = 16_000
/** Anschläge an unregelmäßigen Stellen, `klang` bestimmt die Farbe */
function stück(klang: (t: number) => number, spät = 0, anders = 1): Float32Array {
  const out = new Float32Array(RATE * 20)
  let zeit = 0.3, zufall = 7 * anders
  while (zeit < 19) {
    const von = Math.round((zeit + spät) * RATE)
    for (let i = 0; i < RATE * 0.2; i++) if (von + i >= 0 && von + i < out.length) out[von + i] += Math.exp((-i / RATE) * 18) * klang(i / RATE)
    zufall = (zufall * 16807) % 2147483647
    zeit += 0.15 + (zufall % 5) * 0.11
  }
  return out
}
const ton = (hz: number) => (t: number) => Math.sin(2 * Math.PI * hz * t)

describe("Versatz messen", () => {
  it.each([0, 0.046, -0.03, 0.2131])("anderer Klang, %s s später: Rest unter 5 ms", (spät) => {
    const m = measureOffset(stück(ton(440)), stück((t) => 0.4 * ton(180)(t) + 0.2 * ton(3100)(t), spät), RATE)
    expect(m.sure).toBe(true)
    expect(Math.abs(m.seconds - spät)).toBeLessThan(0.005)
  })
  it("Stille oder ein fremdes Stück verschieben nichts", () => {
    expect(measureOffset(stück(ton(440)), new Float32Array(RATE * 20), RATE)).toMatchObject({ seconds: 0, sure: false })
    expect(measureOffset(new Float32Array(0), stück(ton(440)), RATE).seconds).toBe(0)
  })
})
