import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { AUTOMATION, isCurves, isMasterCurves, withoutForeign } from "./automationModel"
import { LIMITS } from "./limits"

const kurve = (more: object = {}) => ({ param: "pan", on: true, points: [{ tick: 0, value: 0 }, { tick: 10, value: 1, hold: true }], ...more })

describe("Automation, Format", () => {
  it("Regler und Grenzen wie im Backend (tests/test_automation.py vergleicht mit derselben Datei)", () => {
    expect(AUTOMATION).toEqual(JSON.parse(readFileSync(join(__dirname, "automationParams.fixture.json"), "utf8")))
  })
  it("Prüfung: Form, Grenzen, Reihenfolge, je Regler eine", () => {
    for (const gut of [[], [kurve()], [kurve(), kurve({ param: "effects.eq.low.gain_db" })]]) expect(isCurves(gut)).toBe(true)
    const punkte = (...points: unknown[]) => [kurve({ points })]
    for (const falsch of [
      null, {}, [{}], [kurve(), kurve()], [kurve({ param: "mute" })], [kurve({ param: "toString" })], [kurve({ on: 1 })], punkte(), punkte({ tick: 0, value: 1.1 }), punkte({ tick: 0, value: NaN }),
      punkte({ tick: 5, value: 0 }, { tick: 5, value: 0 }), punkte({ tick: 5, value: 0 }, { tick: 4, value: 0 }), punkte({ tick: 0.5, value: 0 }), punkte({ tick: -1, value: 0 }), punkte({ tick: 0, value: 0, hold: false }),
      [kurve({ points: Array.from({ length: LIMITS.curve + 1 }, (_, tick) => ({ tick, value: 0 })) })],
    ]) expect(isCurves(falsch), JSON.stringify(falsch)?.slice(0, 80)).toBe(false)
    expect([isMasterCurves([kurve()]), isMasterCurves([kurve({ param: "gain_db" })])]).toEqual([false, true])
  })
  it("Einträge aus der Zeit vor dem Format fallen weg, eine kaputte Kurve bleibt und wird abgelehnt", () => {
    const song = (automation: unknown) => ({ tracks: [{ id: "a", automation }, { id: "b", automation: [] }] })
    const alt = song([{ x: 1 }, { param: "gain_db", points: [[0, -6]] }, kurve()])
    expect(withoutForeign(alt)).toEqual(song([kurve()]))
    for (const s of [song([kurve()]), song([kurve({ on: "ja" })]), song(null), null, {}]) expect(withoutForeign(s)).toBe(s)
  })
})
