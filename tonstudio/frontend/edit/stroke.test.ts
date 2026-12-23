import { describe, expect, it } from "vitest"
import { cellsOf, type Stroke } from "./stroke"

const p = (tick: number, value: number) => ({ tick, value })
const felder = (stroke: Stroke, step = 10, origin = 0) => {
  const c = cellsOf(stroke, step, origin)
  return c && [...c.values].map((wert, k) => [c.startOf(k), Math.round(wert * 100) / 100])
}

describe("Formen", () => {
  it("ein Punkt füllt sein Feld", () => expect(felder({ kind: "point", ...p(17, 5) })).toEqual([[10, 5]]))
  it("eine Linie trifft Anfang und Ende genau, in beide Richtungen", () => {
    const soll = [[0, 0], [10, 10], [20, 20], [30, 30], [40, 40]]
    expect(felder({ kind: "line", from: p(3, 0), to: p(44, 40) })).toEqual(soll)
    expect(felder({ kind: "line", from: p(44, 40), to: p(3, 0) })).toEqual(soll)
  })
  it("Kurven sind beschleunigt oder gebremst und spiegeln sich", () => {
    const werte = (bend: number) => felder({ kind: "curve", from: p(0, 0), to: p(40, 100), bend })!.map((x) => x[1])
    expect(werte(0)).toEqual([0, 25, 50, 75, 100])
    expect(werte(1)).toEqual([0, 0.39, 6.25, 31.64, 100])      // t hoch 4
    expect(werte(-1)).toEqual([0, 68.36, 93.75, 99.61, 100])
    expect(werte(9)).toEqual(werte(1))
    expect(werte(NaN)[0]).toBe(0)
  })
  it("freie Hand füllt Lücken, beim Zurückgehen gilt der spätere Wert", () => {
    expect(felder({ kind: "free", points: [p(0, 0), p(30, 30), p(31, 50), p(10, 10)] })).toEqual([[0, 0], [10, 10], [20, 30], [30, 50]])
    expect(felder({ kind: "free", points: [p(5, 7)] })).toEqual([[0, 7]])
  })
  it("Felder zählen ab dem Taktstrich, krumme Abstände bleiben in sich stimmig", () => {
    expect(felder({ kind: "line", from: p(0, 1), to: p(12, 3) }, 10, 5)).toEqual([[-5, 1], [5, 3]])
    const c = cellsOf({ kind: "line", from: p(0, 1), to: p(200, 3) }, 40 / 3)!
    for (let k = 0; k < c.values.length; k++) expect([c.indexOf(c.startOf(k)), c.indexOf(c.startOf(k) - 1)]).toEqual([k, k - 1])
  })
  it("Linie in einem Feld: Es gilt das Ziel der Maus", () => {
    expect(felder({ kind: "line", from: p(5, 1), to: p(3, 9) })).toEqual([[0, 9]])
  })
  it("ungültige Punkte zeichnen nichts, riesige Bereiche werden gröber", () => {
    expect(felder({ kind: "line", from: p(NaN, 1), to: p(3, 9) })).toBeUndefined()
    expect(felder({ kind: "free", points: [] })).toBeUndefined()
    expect(felder({ kind: "point", ...p(3, 4) }, NaN)).toEqual([[3, 4]])
    const c = cellsOf({ kind: "line", from: p(0, 0), to: p(1e9, 100) }, 7)!
    expect([c.values.length <= 50_000, c.startOf(1) % 7, c.values[c.values.length - 1]]).toEqual([true, 0, 100])
  })
})
