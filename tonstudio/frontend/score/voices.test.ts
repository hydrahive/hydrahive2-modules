import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import { scoreBars } from "./bars"
import { fitNotes } from "./fit"
import type { ScoreNote } from "./smooth"
import { writeStaff, type BarVoices, type Entry } from "./voices"

const VIER = [{ tick: 0, num: 4, den: 4 }]
const kurz = { whole: "1", half: "2", quarter: "4", eighth: "8", "16th": "16", "32nd": "32" }
/** „4 60+64~“: Viertel mit zwei Köpfen, „~“ davor oder dahinter ist ein Bindebogen */
const zeig = (e: Entry) => `${e.wholeBar ? "takt" : kurz[e.name]}${e.dot ? "." : ""}${e.triplet ? "t" : ""} ${e.heads.map((h) => `${h.tieIn ? "~" : ""}${h.pitch}${h.tieOut ? "~" : ""}`).join("+") || "-"}`
const system = (noten: [number, number, number][], map = VIER, bis = 0): BarVoices[] => {
  const notes = noten.map(([start, end, pitch]) => ({ start, end, pitch })), { bars } = scoreBars(map, Math.max(bis, ...notes.map((n) => n.end)))
  const fit = fitNotes(notes, bars)
  return writeStaff(fit.notes, bars, fit.triplets)
}
const text = (...a: Parameters<typeof system>) => system(...a).map((takt) => takt.map((stimme) => stimme.map(zeig).join(", ")))

describe("Akkorde, Pausen, Bindebögen", () => {
  it("Akkord, Pausen dazwischen und dahinter, leerer Takt", () => {
    expect(text([[0, 480, 64], [0, 480, 60], [960, 1440, 62]], VIER, 3840)).toEqual([["4 60+64, 4 -, 4 62, 4 -"], ["takt -"]])
  })
  it("über den Taktstrich, auch über mehrere Takte", () => {
    expect(text([[1440, 5760, 60]])).toEqual([["2 -, 4 -, 4 60~"], ["1 ~60~"], ["1 ~60"]])
    expect(text([[0, 600, 60]])[0]).toEqual(["4 60~, 16 ~60, 16 -, 8 -, 2 -"])
  })
  it("Triolen je Viertel, eine lange Note darüber bleibt ganz", () => {
    expect(text([[0, 160, 60], [160, 320, 62], [320, 480, 64], [480, 960, 65]])[0]).toEqual(["8t 60, 8t 62, 8t 64, 4 65, 2 -"])
    expect(text([[0, 1920, 40], [0, 160, 60], [160, 320, 62], [320, 480, 64]])[0]).toEqual(["8t 60, 8t 62, 8t 64, 4 -, 2 -", "1 40"])
    expect(text([[0, 160, 60]])[0]).toEqual(["8t 60, 4t -, 4 -, 2 -"])
  })
  it("ungenau Gespieltes wird gerade, der Takt behält seine Länge", () => {
    expect(text([[3, 236, 60], [249, 470, 62], [955, 1433, 64]])[0]).toEqual(["8 60, 8 62, 4 -, 4 64, 4 -"])
  })
})

describe("zwei Stimmen", () => {
  it("Melodie über liegendem Ton, oben ist immer die erste", () => {
    expect(text([[0, 1920, 48], [0, 480, 72], [480, 960, 74], [960, 1920, 76]])[0]).toEqual(["4 72, 4 74, 2 76", "1 48"])
    expect(text([[0, 1920, 48], [480, 960, 74]])[0]).toEqual(["4 -, 4 74, 2 -", "1 48"])
  })
  it("mehr passt nicht: Der früher fertige endet eher, und sein Rest taucht nicht wieder auf", () => {
    // Beim dritten Ton klingen schon zwei: Der tiefe wäre zuerst fertig und endet dort.
    expect(text([[0, 1920, 40], [240, 3840, 50], [480, 2400, 60]])).toEqual([["4 40, 2. 60~", "8 -, 8 50~, 2. ~50~"], ["4 ~60, 4 -, 2 -", "1 ~50"]])
  })
})

it("Zufall: Jede Stimme füllt jeden Takt genau, Bögen passen zusammen, kein Anschlag geht verloren", () => {
  const karten = [VIER, [{ tick: 0, num: 6, den: 8 }], [{ tick: 0, num: 7, den: 8 }, { tick: 5003, num: 3, den: 4 }], [{ tick: 0, num: 5, den: 4 }, { tick: 2400, num: 2, den: 2 }]]
  for (let seed = 1; seed <= 200; seed++) {
    const r = seededRandom(seed), raster = [1, 60, 80, 120, 160, 240][Math.floor(r() * 6)]
    const notes = Array.from({ length: 60 }, (): ScoreNote => { const start = Math.floor((r() * 9000) / raster) * raster; return { start, end: start + raster * (1 + Math.floor(r() * 12)), pitch: 48 + Math.floor(r() * 24) } })
    const { bars } = scoreBars(karten[seed % 4], Math.max(...notes.map((n) => n.end))), fit = fitNotes(notes, bars), staff = writeStaff(fit.notes, bars, fit.triplets)
    const anfaenge = new Set<string>()
    let offen = new Set<number>()
    staff.forEach((voices, i) => {
      const danach = new Set<number>()
      expect(voices.length).toBeLessThanOrEqual(2)
      for (const voice of voices) {
        let at = 0
        for (const e of voice) {
          expect(e.at).toBe(at); at += e.length
          for (const h of e.heads) {
            if (!h.tieIn) anfaenge.add(`${bars[i].at + e.at}/${h.pitch}`)
            else if (e.at === 0) expect(offen.has(h.pitch)).toBe(true)
            if (h.tieOut && at === bars[i].length) danach.add(h.pitch)
          }
        }
        expect(at).toBe(bars[i].length)
        const triolen = voice.filter((e) => e.triplet).reduce((sum, e) => sum + e.length, 0); expect(triolen % 480).toBe(0)
      }
      for (const pitch of offen) expect(voices.some((v) => v[0].heads.some((h) => h.pitch === pitch && h.tieIn))).toBe(true)
      offen = danach
    })
    expect(offen.size).toBe(0)
    expect(anfaenge).toEqual(new Set(fit.notes.map((n) => `${n.start}/${n.pitch}`)))
  }
})
