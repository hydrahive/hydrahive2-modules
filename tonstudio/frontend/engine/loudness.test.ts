// Prüffälle aus EBU Tech 3341: Töne mit 1 kHz auf beiden Seiten. Den Vergleich mit ffmpeg macht tests/test_loudness_browser.py.
import { describe, expect, it } from "vitest"
import { loudnessOf } from "./loudness"

/** Abschnitte aus Spitzenpegel in dB und Dauer in Sekunden */
function ton(rate: number, ...teile: [db: number, sekunden: number][]): Float32Array {
  const out = new Float32Array(teile.reduce((n, [, s]) => n + Math.round(s * rate), 0))
  let i = 0
  for (const [db, s] of teile) for (const bis = i + Math.round(s * rate); i < bis; i++) out[i] = 10 ** (db / 20) * Math.sin((2 * Math.PI * 1000 * i) / rate)
  return out
}
const gesamt = (rate: number, ...teile: [number, number][]) => { const d = ton(rate, ...teile); return loudnessOf([d, d], rate).integrated }

describe("Lautheit", () => {
  it.each([44100, 48000])("EBU Tech 3341 bei %d Hz: höchstens 0,1 LU daneben", (rate) => {
    const faelle: [number, [number, number][]][] = [
      [-23, [[-23, 20]]], [-33, [[-33, 20]]], [-23, [[-36, 10], [-23, 60], [-36, 10]]], [-23, [[-72, 10], [-36, 10], [-23, 60], [-36, 10], [-72, 10]]], [-23, [[-26, 20], [-20, 20.1], [-26, 20]]],
    ]
    for (const [soll, teile] of faelle) expect(Math.abs(gesamt(rate, ...teile) - soll), JSON.stringify(teile)).toBeLessThanOrEqual(0.1)
  })
  it("gleitend und kurz zeigen ihre Fenster, eine Seite allein ist 3 LU leiser, Stille ist −∞", () => {
    const d = ton(48000, [-23, 4], [-43, 1]), leer = new Float32Array(d.length), werte = loudnessOf([d, d], 48000)
    expect(werte.momentary).toBeCloseTo(-43, 0); expect(werte.short).toBeCloseTo(-23 + 10 * Math.log10(2 / 3), 0)
    expect(gesamt(48000, [-23, 5]) - loudnessOf([ton(48000, [-23, 5]), leer.slice(0, 240000)], 48000).integrated).toBeCloseTo(3.01, 1)
    expect(loudnessOf([leer, leer], 48000)).toEqual({ momentary: -Infinity, short: -Infinity, integrated: -Infinity })
    expect(loudnessOf([], 48000).integrated).toBe(-Infinity)
  })
})
