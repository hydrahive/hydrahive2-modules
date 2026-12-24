import { describe, expect, it } from "vitest"
import { setLoudnessTarget } from "../../edit/groups"
import type { Song } from "../../types"
import { distanceTo, levelText, TARGET_IDS, targetId, TARGETS } from "./loudnessModel"

describe("Lautheits-Anzeige", () => {
  it("Abweichung vom Ziel: bis 1 LU passt es, sonst lauter oder leiser, ohne Messung nichts", () => {
    expect([-14, -13, -15].map((x) => distanceTo(-14, x).kind)).toEqual(["hit", "hit", "hit"])
    expect(distanceTo(-14, -12.85)).toEqual({ kind: "louder", lu: 1.2 })
    expect(distanceTo(-23, -30)).toEqual({ kind: "quieter", lu: 7 })
    expect(distanceTo(-14, -Infinity).kind).toBe("none")
  })
  it("Texte und übliche Vorgaben", () => {
    expect([levelText(-14.24, "de"), levelText(-Infinity, "de"), levelText(-0.01, "en"), levelText(-1168.2, "de"), levelText(-70, "de")]).toEqual(["-14,2", "–", "0.0", "–", "-70,0"])
    expect(TARGET_IDS.map((id) => targetId(TARGETS[id]))).toEqual(TARGET_IDS)
    expect(targetId(-15)).toBe("")
  })
  it("Zielwert im Song: begrenzt, ohne Änderung derselbe Song, Lautstärke und Limiter bleiben", () => {
    const limiter = { on: true, ceiling_db: -3, release_ms: 100 }
    const song = { master: { gain_db: -2, loudness_lufs: -14, limiter } } as unknown as Song
    expect(setLoudnessTarget(song, -23).master).toEqual({ gain_db: -2, loudness_lufs: -23, limiter })
    expect([setLoudnessTarget(song, -99).master.loudness_lufs, setLoudnessTarget(song, 5).master.loudness_lufs]).toEqual([-40, 0])
    for (const same of [-14, -14.04, NaN]) expect(setLoudnessTarget(song, same)).toBe(song)
  })
})
