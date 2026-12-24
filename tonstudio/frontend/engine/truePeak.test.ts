import { describe, expect, it } from "vitest"
import { loudnessOf, LoudnessScan } from "./loudness"
import { FRAME_BYTES, pcm24 } from "./pcm24"
import { samplePeak, truePeak } from "./truePeak"

const ton = (n: number, hz: number, phase = 0, amp = 1, rate = 48_000) => Float32Array.from({ length: n }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / rate + phase))
const db = (v: number) => 20 * Math.log10(v)

describe("Spitzen zwischen den Werten", () => {
  it("ein Viertel der Abtastrate, um 45° versetzt: Die Werte zeigen −3 dB, der Klang erreicht 0", () => {
    const side = ton(4800, 12_000, Math.PI / 4).map((v, i) => v * Math.min(1, i / 500, (4799 - i) / 500))
    expect([db(samplePeak(side)), db(truePeak(side))]).toEqual([expect.closeTo(-3.01, 1), expect.closeTo(0, 1)])
  })
  it("tiefe Töne und Stille bleiben, wie sie sind; auch eine Spitze am Rand zählt", () => {
    expect([db(truePeak(ton(48_000, 100, 0, 0.5))), truePeak(new Float32Array(100))]).toEqual([expect.closeTo(-6.02, 1), 0])
    expect([truePeak(Float32Array.of(1, 0, 0)), truePeak(Float32Array.of(0, 0, -1))]).toEqual([1, 1])
  })
  it("in Stücken dasselbe wie am Stück, und nie unter den Werten", () => {
    let seed = 1
    const side = Float32Array.from({ length: 10_000 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1)
    let known = 0
    for (let i = 0; i < side.length; i += 777) known = truePeak(side, i, Math.min(side.length, i + 777), known)
    expect(known).toBe(truePeak(side))
    expect(known).toBeGreaterThan(samplePeak(side))
  })
})

it("Lautheit in krummen Stücken gleicht der am Stück", () => {
  const sides = [ton(100_000, 440, 0, 0.3), ton(100_000, 3000, 0, 0.1)], scan = new LoudnessScan(2, 48_000)
  for (let i = 0; i < 100_000; i += 7001) scan.push(sides, i, Math.min(100_000, i + 7001))
  expect(scan.meter.values.integrated).toBeCloseTo(loudnessOf(sides, 48_000).integrated, 9)
})

describe("PCM mit 24 Bit", () => {
  const links = Float32Array.of(0, 0.5, -0.5, 1, -1, 2), rechts = Float32Array.of(1 / 2 ** 23, -1 / 2 ** 23, 0, -3, 0.25, 0)
  it("kleinstes Byte zuerst, links vor rechts, über 0 dB abgeschnitten", () => {
    const b = pcm24([links, rechts], 0, 6 * FRAME_BYTES), v = new DataView(b.buffer)
    const werte = Array.from({ length: 12 }, (_, i) => v.getUint16(i * 3, true) | (v.getInt8(i * 3 + 2) << 16))
    expect(werte).toEqual([0, 1, 2 ** 22, -1, -(2 ** 22), 0, 2 ** 23 - 1, -(2 ** 23), -(2 ** 23), 2 ** 21, 2 ** 23 - 1, 0])
  })
  it("Stücke jeder Größe ergeben zusammen dieselbe Datei, auch mitten in einem Wert geteilt", () => {
    const ganz = pcm24([links, rechts], 0, 36, 0.7)
    for (const size of [1, 4, 6, 7, 35, 36, 100]) {
      const teile: number[] = []
      for (let at = 0; at < 36; at += size) teile.push(...pcm24([links, rechts], at, Math.min(36, at + size), 0.7))
      expect(teile).toEqual([...ganz])
    }
  })
})
