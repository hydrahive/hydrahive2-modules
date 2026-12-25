import { describe, expect, it } from "vitest"
import { evenLevels, type SoundLevel } from "./evenLevels"

const nach = (klänge: SoundLevel[]) => evenLevels(klänge).map((db, i) => ({ laut: klänge[i].loudness + db, spitze: klänge[i].truePeakDb + db }))

describe("Gleich laut beim Umschalten", () => {
  it("wo Platz ist, richten sich alle nach dem lautesten", () => {
    expect(evenLevels([{ loudness: -20, truePeakDb: -12 }, { loudness: -14, truePeakDb: -2 }])).toEqual([6, 0])
  })
  it("fehlt einem der Platz, werden alle leiser statt dass einer übersteuert", () => {
    const klänge = [{ loudness: -22, truePeakDb: -3 }, { loudness: -9, truePeakDb: 0.4 }, { loudness: -14, truePeakDb: -1 }]
    for (const { laut, spitze } of nach(klänge)) {
      expect(laut).toBeCloseTo(-20, 9)
      expect(spitze).toBeLessThanOrEqual(-1 + 1e-9)
    }
  })
  it("Stille zählt nicht mit, nichts ergibt nichts", () => {
    const still = { loudness: -Infinity, truePeakDb: -Infinity }
    expect(evenLevels([still, { loudness: -20, truePeakDb: -8 }, { loudness: -18, truePeakDb: -8 }])).toEqual([0, 2, 0])
    expect(evenLevels([still])).toEqual([0])
    expect(evenLevels([])).toEqual([])
  })
})
