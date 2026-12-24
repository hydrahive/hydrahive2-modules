import { describe, expect, it } from "vitest"
import { DEFAULTS, type AllEffects } from "../../edit/effectModel"
import { biquadDb, eqDb, filterDb, hzPlace, placeHz } from "./fxCurve"

const RATE = 48000
const eq = (patch: Partial<AllEffects["eq"]>): AllEffects["eq"] => ({ ...DEFAULTS.eq, ...patch })

describe("Kurven von Filter und EQ", () => {
  it("Tief- und Hochpass: an der Grenzfrequenz steht die Güte, dahinter fällt es mit 12 dB je Oktave", () => {
    for (const type of ["lowpass", "highpass"] as const) for (const q of [0.71, 4]) {
      expect(filterDb({ on: true, type, freq: 1000, q }, 1000, RATE)).toBeCloseTo(20 * Math.log10(q), 1)
    }
    const at = (hz: number) => filterDb({ on: true, type: "lowpass", freq: 200, q: 0.71 }, hz, RATE)
    expect(at(20)).toBeCloseTo(0, 1)
    expect(at(1600) - at(3200)).toBeCloseTo(12, 0)
    expect(filterDb({ on: true, type: "bandpass", freq: 1000, q: 2 }, 1000, RATE)).toBeCloseTo(0, 6)
  })
  it("EQ in Grundstellung ist gerade, jedes Band hebt seine Stelle", () => {
    for (const hz of [20, 400, 2500, 20000]) expect(eqDb(eq({}), hz, RATE)).toBeCloseTo(0, 9)
    expect(eqDb(eq({ low: { freq: 100, gain_db: 12 } }), 20, RATE)).toBeCloseTo(12, 0)
    expect(eqDb(eq({ low: { freq: 100, gain_db: 12 } }), 100, RATE)).toBeCloseTo(6, 6)
    expect(eqDb(eq({ low_mid: { freq: 400, gain_db: -9, q: 1 } }), 400, RATE)).toBeCloseTo(-9, 6)
    expect(eqDb(eq({ high_mid: { freq: 2500, gain_db: 6, q: 3 } }), 2500, RATE)).toBeCloseTo(6, 6)
    expect(eqDb(eq({ high: { freq: 8000, gain_db: -18 } }), 20000, RATE)).toBeCloseTo(-18, 0)
    expect(biquadDb({ kind: "highshelf", freq: 8000, gain_db: 10 }, 8000, RATE)).toBeCloseTo(5, 6)
  })
  it("Die Frequenzachse läuft logarithmisch von 20 Hz bis 20 kHz", () => {
    expect([hzPlace(20), hzPlace(20000)]).toEqual([0, 1])
    expect(placeHz(hzPlace(440))).toBeCloseTo(440, 6)
  })
})
