// Songablauf mit Automation: Jedes Stück behält seine Kurve, auch wenn der Schnitt mitten in einer Schräge liegt.
import { describe, expect, it } from "vitest"
import type { Section, Song } from "../types"
import { valueAt } from "./automation"
import type { AutomationParam, AutomationPoint } from "./automationModel"
import { duplicateGroup, releaseGroup } from "./groups"
import { LIMITS } from "./limits"
import { deleteSection, duplicateSection, moveSection } from "./sections"
import { duplicateTrack } from "./tracks"

const T = 1920
const pt = (tick: number, value: number, hold = false): AutomationPoint => ({ tick, value, ...(hold && { hold: true as const }) })
const section = (id: string, n: number): Section => ({ id, name: id, kind: "verse", tick_start: n * 2 * T, tick_end: (n + 1) * 2 * T, lyrics_section: null })
/** A, B, C mit je zwei Takten. Dieselbe Kurve an Spur, Gruppe und Summe */
const song = (points: AutomationPoint[], param: AutomationParam = "gain_db") => {
  const automation = [{ param, on: true, points }]
  return {
    title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: ["a", "b", "c"].map(section), patterns: {},
    tracks: [{ id: "t1", name: "x", kind: "audio", group: "g1", clips: [], automation }, { id: "t2", name: "y", kind: "audio", clips: [], automation: [] }],
    groups: [{ id: "g1", name: "G", automation }], master: { gain_db: 0, loudness_lufs: -14, automation }, lyrics: { ref: null }, score: { ref: null },
  } as unknown as Song
}
const points = (s: Song) => s.tracks[0].automation[0].points
const start = (s: Song, id: string) => s.sections.find((x) => x.id === id)!.tick_start
function gleich(vorher: Song, nachher: Song, from: number, at: number, length = 2 * T) {
  const { param } = vorher.tracks[0].automation[0]
  const off = (t: number) => Math.abs(valueAt(points(nachher), at + t, param) / (valueAt(points(vorher), from + t, param) || 1) - (valueAt(points(vorher), from + t, param) === 0 ? 0 : 1))
  // Nur ein `expect` je Aufruf: Tausende davon dauerten auf langsamen Rechnern länger, als ein Test darf.
  let [worst, tick] = [off(length - 1), length - 1]
  for (let t = 0; t < length; t += 1 + (t % 37)) if (!(off(t) <= worst)) [worst, tick] = [off(t), t]
  expect(worst, `Tick ${from + tick}`).toBeLessThan(1e-7)
}
const KURVEN: Record<string, AutomationPoint[]> = {
  "Schräge über alle Schnitte": [pt(0, -20), pt(T, -40), pt(5 * T, 0), pt(6 * T, -10)],
  "gehalten über die Schnitte": [pt(0, -20), pt(T, -40, true), pt(5 * T, 0), pt(6 * T, -10)],
  "beginnt spät und endet früh": [pt(T, -30), pt(3 * T, -5)],
  "Punkte genau an den Grenzen": [pt(0, -20), pt(2 * T, -40), pt(4 * T, 0, true), pt(6 * T, -10)],
  "nur ein Punkt": [pt(3 * T, -6)],
}
describe.each(Object.entries(KURVEN))("%s", (_name, kurve) => {
  it("verschieben, verdoppeln, löschen: alle Stücke behalten ihren Verlauf, an Spur, Gruppe und Summe", () => {
    const s = song(kurve)
    const n = moveSection(s, "b", 0)
    for (const id of ["a", "b", "c"]) gleich(s, n, start(s, id), start(n, id))
    expect(n.groups![0].automation![0].points).toEqual(points(n)); expect(n.master.automation![0].points).toEqual(points(n))
    const mehr = duplicateSection(s, "b")
    gleich(s, mehr, 0, 0, 4 * T); gleich(s, mehr, 2 * T, 4 * T, 4 * T); gleich(s, mehr, 6 * T, 8 * T)
    const weniger = deleteSection(s, "b")
    gleich(s, weniger, 0, 0); gleich(s, weniger, 4 * T, 2 * T, 4 * T)
    for (const x of [n, mehr, weniger]) {
      const ticks = points(x).map((p) => p.tick)
      expect(ticks).toEqual([...new Set(ticks)].sort((a, b) => a - b))
    }
  })
  it.each([["a", 6 * T], ["b", 0], ["b", 6 * T], ["c", 0]])("%s nach %i und zurück, 20-mal: Der Verlauf ist der alte, ohne Zusatzpunkte", (id, to) => {
    const s = song(kurve)
    const back = start(s, id) < to ? start(s, id) : start(s, id) + 2 * T
    let n = s
    for (let i = 0; i < 20; i++) n = moveSection(moveSection(n, id, to), id, back)
    gleich(s, n, 0, 0, 7 * T)
    expect(points(n).map((p) => [p.tick, !!p.hold])).toEqual(kurve.map((p) => [p.tick, !!p.hold]))
  })
  it("verdoppeln und die Kopie löschen auch", () => {
    const n = duplicateSection(song(kurve), "b")
    expect(points(deleteSection(n, n.sections.filter((x) => x.name === "b")[1].id)).map((p) => p.tick)).toEqual(kurve.map((p) => p.tick))
  })
})

it("Punkte vor dem Umbau bleiben dieselben Objekte, Spuren ohne Kurven auch", () => {
  const s = song(KURVEN["Punkte genau an den Grenzen"]), n = moveSection(s, "c", 2 * T)
  expect([points(n)[0] === points(s)[0], n.tracks[1] === s.tracks[1]]).toEqual([true, true])
})
it("zu viele Punkte durch Verdoppeln: Meldung statt halber Kurve", () => {
  const voll = Array.from({ length: LIMITS.curve }, (_, i) => pt(i, 0))
  expect(() => duplicateSection(song(voll), "b")).toThrow("10.000 Punkte")
})
describe("Spuren und Gruppen", () => {
  const s = song(KURVEN["Schräge über alle Schnitte"])
  it("Duplizieren nimmt die Kurven mit", () => {
    expect(duplicateTrack(s, "t1").tracks[1].automation).toEqual(s.tracks[0].automation)
    const n = duplicateGroup(s, "g1")
    expect([n.groups![1].automation, n.tracks[1].automation]).toEqual([s.groups![0].automation, s.tracks[0].automation])
  })
  it("Gruppe auflösen: Ihre Kurven gehen mit ihr, die der Spuren und der Summe bleiben", () => {
    const n = releaseGroup(s, "g1")
    expect(["groups" in n, n.tracks[0].automation === s.tracks[0].automation, n.master === s.master]).toEqual([false, true, true])
  })
})

it.each(["gain_db", "effects.filter.freq"] as const)("300 zufällige Kurven für %s: Jeder Umbau behält jeden Verlauf, hin und zurück ist wieder die alte Kurve", (param) => {
  let seed = 7
  const zufall = (n: number) => { seed = (seed * 48271) % 2147483647; return seed % n }
  for (let i = 0; i < 300; i++) {
    const ticks = [...new Set(Array.from({ length: 1 + zufall(7) }, () => (zufall(3) === 0 ? zufall(8) * T : Math.max(0, zufall(8) * T + zufall(5) - 2))))].sort((a, b) => a - b)
    const kurve = ticks.map((tick) => pt(tick, param === "gain_db" ? zufall(85) - 60 : 20 + zufall(19981), zufall(3) === 0))
    const s = song(kurve, param), id = "abc"[zufall(3)], ziel = [0, 2, 4, 6][zufall(4)] * T
    const n = moveSection(s, id, ziel)
    for (const x of ["a", "b", "c"]) gleich(s, n, start(s, x), start(n, x))
    gleich(s, n, 6 * T, 6 * T)
    const mehr = duplicateSection(s, id)
    gleich(s, mehr, start(s, id), start(s, id) + 2 * T)
    const z = moveSection(n, id, start(n, id) > start(s, id) ? start(s, id) : start(s, id) + 2 * T)
    gleich(s, z, 0, 0, 8 * T)
    expect(points(z).length, JSON.stringify([kurve, id, ziel])).toBeLessThanOrEqual(kurve.length)
  }
})
