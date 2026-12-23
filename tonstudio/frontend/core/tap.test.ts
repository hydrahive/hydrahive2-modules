import { describe, expect, it } from "vitest"
import type { Song } from "../types"
import { addTap, setTappedTempo, TAP_PAUSE_MS, tapRate, tempoIndex } from "./tap"

const reihe = (...zeiten: number[]) => zeiten.reduce<number[]>(addTap, [])
const lied = (tempo_map: Song["tempo_map"], den = 4) =>
  ({ bpm: tempo_map[0]?.bpm, tempo_map, signature_map: [{ tick: 0, num: den === 8 ? 6 : 4, den }] }) as unknown as Song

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
  it("ändert nur den Tempo-Abschnitt an der Songstelle", () => {
    const song = lied([{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 90 }, { tick: 3840, bpm: 60 }])
    expect(setTappedTempo(song, 1920 - 1e-7, 100.4).tempo_map.map((p) => p.bpm)).toEqual([120, 100, 60])
    expect(setTappedTempo(song, 1919, 100)).toMatchObject({ bpm: 100, tempo_map: [{ tick: 0, bpm: 100 }, { bpm: 90 }, { bpm: 60 }] })
    expect(setTappedTempo(song, 99_999, 70)).toMatchObject({ bpm: 120, tempo_map: [{ bpm: 120 }, { bpm: 90 }, { tick: 3840, bpm: 70 }] })
    expect(song.tempo_map.map((p) => p.bpm)).toEqual([120, 90, 60])
  })
  it("lässt den Song gleich, wenn sich nichts ändert, und hält die Grenze des Formats", () => {
    const song = lied([{ tick: 0, bpm: 120 }])
    expect(setTappedTempo(song, 0, 120.3)).toBe(song)
    expect(setTappedTempo(song, 0, 5000).bpm).toBe(400)
  })
  it("zählt wie der Klick: Achtel bei 6/8", () => {
    expect(setTappedTempo(lied([{ tick: 0, bpm: 120 }], 8), 0, 180).bpm).toBe(90)
  })
  it("findet den geltenden Abschnitt", () => {
    expect([0, 1919, 1920].map((t) => tempoIndex([{ tick: 0, bpm: 1 }, { tick: 1920, bpm: 2 }], t))).toEqual([0, 0, 1])
  })
})
