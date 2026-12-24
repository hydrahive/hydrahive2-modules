import { describe, expect, it, vi } from "vitest"
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
import { HOLD_S, nextShown, peakText, resetPeak, SILENT, useClipped } from "./mixLevels"
import { faderDb, faderShare, stepDb } from "./faderModel"

describe("Pegel", () => {
  it("Spitze bleibt stehen, fällt danach und springt mit einem höheren Pegel sofort hoch", () => {
    let s = nextShown(SILENT, 0.8, 0.02)
    expect(s).toEqual({ bar: 0.8, hold: 0.8, age: 0 })
    for (let t = 0; t < HOLD_S - 0.1; t += 0.02) s = nextShown(s, 0, 0.02)
    expect([s.bar, s.hold]).toEqual([0, 0.8])
    for (let i = 0; i < 20; i++) s = nextShown(s, 0.1, 0.02)
    expect(s.hold).toBeLessThan(0.8); expect(s.hold).toBeGreaterThanOrEqual(0.1)
    expect(nextShown(s, 0.9, 0.02).hold).toBe(0.9)
    for (let i = 0; i < 200; i++) s = nextShown(s, 0, 0.02)
    expect([s.bar, s.hold]).toEqual([0, 0])
  })
  it("Text in dB; ein Klick löscht nur diesen Kanalzug", () => {
    expect([peakText(0.5, "de"), peakText(2, "de"), peakText(0, "de"), peakText(1, "en")]).toEqual(["-6,0", "6,0", "–", "0.0"])
    useClipped.setState({ keys: new Set(["track a", "master "]) }); resetPeak("track a")
    expect([...useClipped.getState().keys]).toEqual(["master "])
  })
})
describe("Fader", () => {
  it("Weg und dB passen zusammen, ganz unten und oben ist Schluss", () => {
    for (const db of [-60, -30, -6, 0, 12, 24]) expect(faderDb(faderShare(db))).toBeCloseTo(db, 9)
    expect([faderDb(-1), faderDb(2), faderShare(0) > 0.6]).toEqual([-60, 24, true])
  })
  it("Tasten: Pos1 ist ganz unten, Ende ganz oben, 0 und Entf stellen 0 dB ein", () => {
    expect(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", "Digit0", "Numpad0", "Delete", "Backspace", "KeyA"].map((c) => stepDb(c, -3))).toEqual([-2.5, -3.5, 0, -6, -60, 24, 0, 0, 0, null, null])
    expect([stepDb("ArrowUp", 24), stepDb("PageDown", -59)]).toEqual([24, -60])
  })
})
