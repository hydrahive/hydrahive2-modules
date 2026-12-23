import { describe, expect, it } from "vitest"
import type { MidiEvent, Note, Pattern } from "../types"
import { changeVelocity, drawVelocity, setVelocity } from "./lanes"

const muster = (notes: Note[], events: MidiEvent[] = [], length = 1920): Pattern =>
  ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
const p = (tick: number, value: number) => ({ tick, value })

describe("Anschlag", () => {
  const extra = { p: 0.5 }
  const a: Note = [0, 100, 60, 20], b: Note = [480, 100, 62, 60, extra], c: Note = [960, 100, 64, 120]
  const m = muster([a, b, c])
  const staerken = (notes: readonly Note[]) => notes.map((x) => x[3])

  it("setzen: nur gewählte, 1–127, Zusatz und Auswahl bleiben an der Note", () => {
    const e = setVelocity(m, new Set([b]), 300)
    expect([staerken(e.notes), e.notes[0] === a, e.notes[2] === c, e.notes[1][4] === extra]).toEqual([[20, 127, 120], true, true, true])
    expect([...e.chosen]).toEqual([e.notes[1]])
    expect(staerken(setVelocity(m, new Set([b]), -5).notes)).toEqual([20, 1, 120])
  })
  it("ändern: Die Abstände bleiben auch am Rand", () => {
    const alle = new Set(m.notes)
    expect(staerken(changeVelocity(m, alle, 5).notes)).toEqual([25, 65, 125])
    expect(staerken(changeVelocity(m, alle, 50).notes)).toEqual([27, 67, 127])
    expect(staerken(changeVelocity(m, alle, -50).notes)).toEqual([1, 41, 101])
  })
  it("nichts geändert ist dieselbe Liste", () => {
    for (const e of [setVelocity(m, new Set([b]), 60), setVelocity(m, new Set([b]), NaN), changeVelocity(m, new Set(), 9), changeVelocity(m, new Set([a]), NaN),
      drawVelocity(m, null, { kind: "point", ...p(300, 9) }, { step: 120 }), drawVelocity(m, null, { kind: "free", points: [] })]) expect(e.notes).toBe(m.notes)
  })
  it("zeichnen: ohne Auswahl alle Noten im Bereich, sonst nur gewählte", () => {
    const linie = { kind: "line", from: p(0, 10), to: p(960, 110) } as const
    const ohne = drawVelocity(m, null, linie)
    expect([staerken(ohne.notes), ohne.chosen.size]).toEqual([[10, 60, 110], 0])
    expect(ohne.notes[1]).toBe(b)
    const mit = drawVelocity(m, new Set([c]), linie)
    expect([staerken(mit.notes), [...mit.chosen][0] === mit.notes[2]]).toEqual([[20, 60, 110], true])
    expect(staerken(drawVelocity(m, null, { ...linie, kind: "curve", bend: 1 }).notes)).toEqual([10, 16, 110])
    expect(staerken(drawVelocity(m, null, { kind: "line", from: p(100, 1), to: p(500, 1) }).notes)).toEqual([20, 1, 120])
  })
  it("ein Punkt trifft den ganzen Akkord im Rasterfeld", () => {
    const akkord = muster([[482, 9, 60, 50], [490, 9, 64, 70], [600, 9, 67, 70]])
    expect(staerken(drawVelocity(akkord, null, { kind: "point", ...p(500, 99) }, { step: 120 }).notes)).toEqual([99, 99, 70])
  })
})
