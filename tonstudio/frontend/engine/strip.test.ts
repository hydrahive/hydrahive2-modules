import { describe, expect, it } from "vitest"
import { freeOffset, patchOf } from "./banks"
import { audibleIds, dbToGain } from "./strip"

const t = (id: string, mute = false, solo = false) => ({ id, mute, solo })

describe("Stumm und Solo", () => {
  it("ohne Solo klingt alles, was nicht stumm ist", () => {
    expect([...audibleIds([t("a"), t("b", true)])]).toEqual(["a"])
  })
  it("mit Solo klingen nur Solo-Spuren, Stumm gewinnt", () => {
    expect([...audibleIds([t("a"), t("b", false, true), t("c", true, true)])]).toEqual(["b"])
  })
})

describe("Lautstärke", () => {
  it("0 dB ist unverändert, -6 dB rund halb, -60 dB ganz still", () => {
    expect(dbToGain(0)).toBe(1)
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3)
    expect(dbToGain(-60)).toBe(0)
  })
})

describe("Klangbänke", () => {
  it("mitgelieferte Bank ohne Versatz, 16 eigene mit je eigenem, danach voll", () => {
    expect(freeOffset("builtin", [20])).toBe(0)
    const used: number[] = [0]
    for (let i = 0; i < 16; i++) used.push(freeOffset(`b${i}`, used)!)
    expect(new Set(used).size).toBe(17)
    expect(Math.max(...used)).toBeLessThanOrEqual(127)
    expect(freeOffset("noch eine", used)).toBeNull()
  })
  it("Versatz wirkt auf die Banknummer und läuft nicht über", () => {
    expect(patchOf({ bank: 8, program: 5, drums: false }, 20)).toEqual({ msb: 28, lsb: 0, program: 5, drums: false })
    expect(patchOf({ bank: 127, program: 0, drums: true }, 20).msb).toBe(127)
    expect(patchOf({ bank: 130, program: 0, drums: false }, 0)).toMatchObject({ msb: 2, lsb: 1 })
  })
})
