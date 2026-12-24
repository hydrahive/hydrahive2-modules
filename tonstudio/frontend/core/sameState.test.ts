import { describe, expect, it } from "vitest"
import type { MidiEvent } from "../types"
import { sameState } from "./sameState"

const cc = (c: number, v: number): MidiEvent => [0, "cc", c, v]
/** RPN `nr` auf `value` */
const rpn = (nr: number, value: number) => [cc(101, 0), cc(100, nr), cc(6, value)]

describe("sameState", () => {
  it("mehrere Parameter: Es zählt, welcher Wert zu welchem gehört", () => {
    expect(sameState([...rpn(0, 5), ...rpn(1, 5), ...rpn(2, 7)], [...rpn(0, 7), ...rpn(1, 5), ...rpn(2, 7)])).toBe(false)
    expect(sameState([...rpn(0, 5), ...rpn(1, 7)], [...rpn(0, 7), ...rpn(1, 5)])).toBe(false)
    expect(sameState(rpn(0, 2), [cc(99, 0), cc(98, 0), cc(6, 2)])).toBe(false)
  })
  it("dieselben Durchläufe öfter oder in anderer Reihenfolge: gleich", () => {
    const round = [cc(0, 1), [0, "program", 4] as MidiEvent, ...rpn(0, 12), cc(7, 90)]
    expect(sameState(round, [...round, ...round, ...round])).toBe(true)
    expect(sameState([cc(7, 90), cc(10, 20)], [cc(10, 20), cc(7, 90)])).toBe(true)
  })
  it("Bank, Programm, Regler, Feinwert und Schritte zählen", () => {
    expect(sameState([cc(0, 1), [0, "program", 4]], [cc(0, 2), [0, "program", 4]])).toBe(false)
    expect(sameState([cc(0, 1), [0, "program", 4], cc(0, 2)], [cc(0, 2), [0, "program", 4]])).toBe(false)
    expect(sameState([cc(7, 90)], [cc(7, 91)])).toBe(false)
    expect(sameState([[0, "bend", 0]], [[0, "bend", 100]])).toBe(false)
    expect(sameState([...rpn(0, 2), cc(38, 5)], rpn(0, 2))).toBe(false)
    expect(sameState([...rpn(0, 2), cc(96, 0)], rpn(0, 2))).toBe(false)
  })
  it("„Regler zurücksetzen“ zwischen Auswahl und Wert ist etwas anderes als davor", () => {
    expect(sameState([cc(101, 0), cc(100, 0), cc(121, 0), cc(6, 2)], [cc(121, 0), ...rpn(0, 2)])).toBe(false)
  })
})
