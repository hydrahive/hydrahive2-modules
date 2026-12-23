import { describe, expect, it } from "vitest"
import { addTap, TAP_PAUSE_MS, tapRate } from "./tap"

const reihe = (...zeiten: number[]) => zeiten.reduce<number[]>(addTap, [])

describe("Tippen fürs Tempo", () => {
  it("mittelt die Abstände und wartet auf den dritten Schlag", () => {
    expect(tapRate(reihe())).toBeNull()
    expect(tapRate(reihe(0, 500))).toBeNull()
    expect(tapRate(reihe(0, 480, 1000))).toBeCloseTo(120)
    expect(tapRate(reihe(7, 7, 7))).toBeNull()
  })
  it("nimmt nur die letzten acht Schläge", () => {
    const langsam = Array.from({ length: 10 }, (_, i) => i * 1000)
    const schnell = Array.from({ length: 8 }, (_, i) => 9500 + i * 500)
    expect(tapRate(reihe(...langsam, ...schnell))).toBeCloseTo(120)
  })
  it("setzt nach einer Pause neu an", () => {
    expect(reihe(0, 500, 1000, 1000 + TAP_PAUSE_MS)).toHaveLength(4)
    expect(reihe(0, 500, 1000, 1001 + TAP_PAUSE_MS)).toEqual([1001 + TAP_PAUSE_MS])
  })
})
