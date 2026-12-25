import { describe, expect, it } from "vitest"
import { drumPlace } from "./drums"
import type { Clef, Tonality } from "./spelling"
import { drumMoved, drumSteps, ledgers, pitchAtStage, stageAt, stageOf, stageOfPitch, stageY, staffAt } from "./staves"

const G: Clef = { sign: "G", line: 2, octave: 0 }, F: Clef = { sign: "F", line: 4, octave: 0 }, C: Tonality = { fifths: 0, minor: false }
const box = { top: 100, gap: 10 }, at = (clef: Clef, y: number, key = C) => pitchAtStage(stageAt(box, clef, y), key, false)

describe("Höhe auf dem Papier und Tonhöhe", () => {
  it("Linien und Zwischenräume, Hilfslinien, Bass- und Oktavschlüssel", () => {
    expect([140, 135, 130, 100, 150, 90].map((y) => at(G, y))).toEqual([64, 65, 67, 77, 60, 81])
    expect([140, 110, 90, 150].map((y) => at(F, y))).toEqual([43, 53, 60, 40])
    expect([at({ ...G, octave: 1 }, 140), at({ ...F, octave: -1 }, 140)]).toEqual([76, 31]); expect([at(G, 142.4), at(G, 137.6)]).toEqual([64, 64])
  })
  it("Vorzeichen der Tonart", () => { expect(at(G, 135, { fifths: 1, minor: false })).toBe(66); expect(at(G, 140, { fifths: -3, minor: false })).toBe(63); expect(at(G, 125, { fifths: -7, minor: false })).toBe(68) })
  it("hin und zurück in allen Tonarten", () => {
    for (let fifths = -7; fifths <= 7; fifths++) for (const clef of [G, F]) for (let stage = 10; stage < 55; stage++) {
      const key = { fifths, minor: false }; expect(stageAt(box, clef, stageY(box, clef, stage))).toBe(stage); expect(stageOfPitch(pitchAtStage(stage, key, false), key, false)).toBe(stage)
    }
  })
  it("zwei Systeme: die Grenze liegt in der Mitte", () => { const staves = [box, { top: 220, gap: 10 }]; expect([0, 140, 179, 181, 400].map((y) => staffAt(staves, y))).toEqual([0, 0, 0, 1, 1]) })
  it("Hilfslinien nur außerhalb", () => { const e = stageOf("E", 4); expect([ledgers(e, G), ledgers(e - 1, G), ledgers(e - 2, G), ledgers(e - 5, G), ledgers(e + 9, G), ledgers(e + 12, G)]).toEqual([[], [], [e - 2], [e - 2, e - 4], [], [e + 10, e + 12]]) })
})
describe("Schlagzeug von Linie zu Linie", () => {
  it("jede Linie hat einen Klang, der dort steht", () => {
    expect([[..."FCG"].map((s, i) => pitchAtStage(stageOf(s as "F", [4, 5, 5][i]), C, true))]).toEqual([[36, 38, 42]])
    for (const pitch of [44, 36, 41, 43, 38, 45, 48, 51, 42, 49]) { const { step, octave } = drumPlace(pitch); expect(pitchAtStage(stageOf(step, octave), C, true)).toBe(pitch) }
  })
  it("wandert zum nächsten Klang und hält am Rand", () => {
    expect([drumMoved(36, 1), drumMoved(35, 1), drumMoved(35, 0), drumMoved(49, 1), drumMoved(44, -1)]).toEqual([41, 41, 35, null, null])
    expect([drumSteps(36, 1), drumSteps(36, 4), drumSteps(36, 0), drumSteps(49, 5)]).toEqual([1, 3, 0, 0])
  })
})
