import { describe, expect, it } from "vitest"
import type { Note, Pattern } from "../types"
import { cellNotes, clearStep, setExtra, setGrid, setRow, setStep, stepOf, stepTick, stepTicks } from "./beat"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"

const KICK = 36
const SNARE = 38
const HAT = 42
const muster = (notes: Note[] = [], steps = 16, length = 1920): Pattern =>
  ({ name: "", kind: "drums", length, grid: { steps, swing: 0 }, notes, events: [] })
const mit = (p: Pattern, notes: readonly Note[]): Pattern => ({ ...p, notes: [...notes] })

/** Name, Schritte, Länge in Ticks */
const RASTER: [string, number, number][] = [
  ["8 Schritte", 8, 1920], ["16 Schritte", 16, 1920], ["64 Schritte", 64, 7680], ["Achteltriolen", 12, 1920],
  ["Sechzehnteltriolen", 24, 1920], ["7/8 in Sechzehnteln", 14, 1680], ["5/4 in Sechzehnteln", 20, 2400],
  ["5/4 in Triolen", 15, 2400], ["7/8 krumm geteilt", 9, 1680], ["gebrochener Schritt", 64, 1000],
]

describe("Schritt und Tick", () => {
  it.each(RASTER)("%s: jeder Schritt findet sich wieder, das Raster endet genau am Pattern-Ende", (_, steps, length) => {
    const p = muster([], steps, length)
    expect(stepTicks(p) * steps).toBeCloseTo(length)
    expect(stepTick(p, 0)).toBe(0)
    expect(stepTick(p, steps)).toBe(length)
    for (let s = 0; s < steps; s++) {
      expect(Math.abs(stepTick(p, s) - s * stepTicks(p))).toBeLessThanOrEqual(0.5)
      expect(stepOf(p, stepTick(p, s))).toBe(s)
    }
  })
  it.each(RASTER)("%s: jeder Tick gehört zum nächstgelegenen Schritt", (_, steps, length) => {
    const p = muster([], steps, length)
    const alle = Array.from({ length: steps }, (_x, s) => stepTick(p, s))
    for (let tick = 0; tick < length; tick++) {
      const nah = Math.min(...alle.map((t) => Math.abs(t - tick)))
      expect(Math.abs(stepTick(p, stepOf(p, tick)) - tick)).toBe(nah)
    }
  })
  it("Stellen in Triolen, 7/8 und 5/4", () => {
    expect([1, 2, 3].map((s) => stepTick(muster([], 12), s))).toEqual([160, 320, 480])
    expect(stepTick(muster([], 14, 1680), 13)).toBe(1560)
    expect(stepTick(muster([], 20, 2400), 19)).toBe(2280)
  })
  it("Mitte zählt zum späteren, kurz vor dem Ende bleibt es der letzte, außerhalb −1", () => {
    const p = muster()
    expect([59, 60, 119, 121, 1919].map((t) => stepOf(p, t))).toEqual([0, 1, 1, 1, 15])
    expect([-1, 1920, NaN, Infinity].map((t) => stepOf(p, t))).toEqual([-1, -1, -1, -1])
  })
})

describe("Felder", () => {
  it.each(RASTER)("%s: alle Felder setzen und wieder leeren", (_, steps, length) => {
    let p = muster([], steps, length)
    for (let s = 0; s < steps; s++) p = mit(p, setStep(p, s, KICK, 100).notes)
    expect(p.notes.map((n) => n[0])).toEqual(Array.from({ length: steps }, (_x, s) => stepTick(p, s)))
    expect(p.notes.reduce((sum, n) => sum + n[1], 0)).toBe(length)
    for (let s = 0; s < steps; s++) {
      expect(cellNotes(p, s, KICK)).toHaveLength(1)
      p = mit(p, clearStep(p, s, KICK).notes)
    }
    expect(p.notes).toEqual([])
  })
  it("setzt eine neue Note, wählt sie aus und lässt alle anderen dieselben Objekte", () => {
    const p = muster([[0, 100, KICK, 100], [130, 50, SNARE, 40, { p: 0.5 }]])
    const { notes, chosen } = setStep(p, 4, SNARE, 127)
    expect(notes[2]).toEqual([480, 120, SNARE, 127])
    expect([...chosen]).toEqual([notes[2]])
    expect(notes[0]).toBe(p.notes[0])
    expect(notes[1]).toBe(p.notes[1])
  })
  it("eine krumme Note gehört zum Feld und bleibt beim Ändern des Anschlags liegen", () => {
    const p = muster([[473, 77, SNARE, 90, { r: 3, s: -4 }]])
    expect(cellNotes(p, 4, SNARE)).toEqual(p.notes)
    expect(setStep(p, 4, SNARE, 120).notes).toEqual([[473, 77, SNARE, 120, { r: 3, s: -4 }]])
  })
  it("ein Vorschlag bleibt leiser als der Schlag", () => {
    const p = muster([[460, 20, SNARE, 30], [480, 100, SNARE, 120]])
    expect(setStep(p, 4, SNARE, 60).notes.map((n) => n[3])).toEqual([15, 60])
  })
  it("leert auch krumme Noten, aber nur dieses Feld und diese Zeile", () => {
    const p = muster([[473, 77, SNARE, 90], [480, 77, HAT, 90], [605, 77, SNARE, 90]])
    const { notes, chosen } = clearStep(p, 4, SNARE)
    expect(notes).toEqual([p.notes[1], p.notes[2]])
    expect(notes[0]).toBe(p.notes[1])
    expect(chosen.size).toBe(0)
  })
  it("nichts zu tun: dieselbe Liste", () => {
    const p = muster([[473, 77, SNARE, 90]])
    expect(setStep(p, 4, SNARE, 90).notes).toBe(p.notes)
    expect(clearStep(p, 3, SNARE).notes).toBe(p.notes)
    for (const [step, pitch, velocity] of [[-1, 36, 90], [16, 36, 90], [1.5, 36, 90], [0, 128, 90], [0, -1, 90], [0, 36.5, 90], [0, 36, NaN]]) {
      expect(setStep(p, step, pitch, velocity)).toEqual({ notes: p.notes, chosen: new Set() })
      expect(setStep(p, step, pitch, velocity).notes).toBe(p.notes)
    }
    expect(clearStep(p, 16, SNARE).notes).toBe(p.notes)
  })
  it("Anschlag bleibt zwischen 1 und 127", () => {
    expect([0, 200, 64.4].map((v) => setStep(muster(), 0, KICK, v).notes[0][3])).toEqual([1, 127, 64])
  })
  it("volles Pattern: Grenze statt neuer Note, Ändern geht noch", () => {
    const voll = muster(Array.from({ length: LIMITS.notes }, (): Note => [0, 10, KICK, 100]))
    expect(() => setStep(voll, 1, KICK, 100)).toThrow(EditError)
    expect(setStep(voll, 0, KICK, 90).notes).toHaveLength(LIMITS.notes)
  })
})

describe("Zusätze", () => {
  const p = muster([[0, 100, KICK, 100], [130, 50, HAT, 40, { p: 0.5, s: -3 }], [240, 50, HAT, 40, { r: 4 }]])
  it("setzt nur, was angegeben ist, und nur an den genannten Noten", () => {
    const { notes, chosen } = setExtra(p, new Set([p.notes[0], p.notes[1]]), { r: 3 })
    expect(notes).toEqual([[0, 100, KICK, 100, { r: 3 }], [130, 50, HAT, 40, { p: 0.5, r: 3, s: -3 }], p.notes[2]])
    expect(notes[2]).toBe(p.notes[2])
    expect([...chosen]).toEqual([notes[0], notes[1]])
  })
  it("Standardwerte fallen weg, ein leerer Zusatz verschwindet ganz", () => {
    expect(setExtra(p, new Set([p.notes[1]]), { p: 1 }).notes[1]).toEqual([130, 50, HAT, 40, { s: -3 }])
    const leer = setExtra(p, new Set(p.notes), { p: 1, r: 1, s: 0 }).notes
    expect(leer.map((n) => n.length)).toEqual([4, 4, 4])
    expect(leer[0]).toBe(p.notes[0])
  })
  it("hält die Grenzen des Formats ein", () => {
    const mit = (x: object) => setExtra(p, new Set([p.notes[0]]), x).notes[0][4]
    expect(mit({ p: -1, r: 99, s: -2e9 })).toEqual({ p: 0, r: 8, s: -MAX_TICK })
    expect(mit({ p: 2, r: 0, s: 1.4 })).toEqual({ s: 1 })
  })
  it("nichts geändert: dieselbe Liste", () => {
    for (const x of [{}, { r: 4 }, { p: NaN, r: undefined, s: Infinity }]) {
      expect(setExtra(p, new Set([p.notes[2]]), x).notes).toBe(p.notes)
    }
    expect(setExtra(p, new Set(), { r: 2 }).notes).toBe(p.notes)
  })
})

describe("Zeilen", () => {
  const p = muster([[0, 100, KICK, 100]])
  it("legt eine Zeile an, ändert sie und räumt sie wieder weg", () => {
    const stumm = setRow(p, KICK, { mute: true })
    expect(stumm.grid).toEqual({ steps: 16, swing: 0, rows: { 36: { mute: true } } })
    expect(stumm.notes).toBe(p.notes)
    const beide = setRow(setRow(stumm, HAT, { solo: true, swing: 0.5 }), KICK, { swing: 0 })
    expect(beide.grid.rows).toEqual({ 36: { mute: true, swing: 0 }, 42: { solo: true, swing: 0.5 } })
    const ohne = setRow(setRow(beide, KICK, { mute: false, swing: null }), HAT, { solo: false, swing: null })
    expect(ohne).toEqual(p)
    expect("rows" in ohne.grid).toBe(false)
  })
  it("Swing 0 ist eine Angabe, Werte bleiben zwischen 0 und 1", () => {
    expect(setRow(p, HAT, { swing: 0 }).grid.rows).toEqual({ 42: { swing: 0 } })
    expect([-1, 3].map((swing) => setRow(p, HAT, { swing }).grid.rows![42].swing)).toEqual([0, 1])
  })
  it("nichts geändert oder unmögliche Tonhöhe: dasselbe Pattern", () => {
    const q = setRow(p, KICK, { mute: true })
    for (const x of [{}, { mute: true }, { solo: false }, { swing: null }, { swing: NaN }]) expect(setRow(q, KICK, x)).toBe(q)
    for (const pitch of [-1, 128, 1.5, NaN]) expect(setRow(p, pitch, { mute: true })).toBe(p)
  })
})

describe("Raster ändern", () => {
  const p = setRow(muster([[0, 100, KICK, 100], [1800, 100, HAT, 90]]), HAT, { swing: 0.3 })
  it("Noten bleiben liegen, auch hinter dem neuen Ende, Zeilen bleiben", () => {
    const q = setGrid(p, { steps: 12, swing: 0.5, length: 960 })
    expect(q).toMatchObject({ length: 960, grid: { steps: 12, swing: 0.5, rows: { 42: { swing: 0.3 } } } })
    expect(q.notes).toBe(p.notes)
    expect(cellNotes(q, 11, HAT)).toEqual([])
    expect(cellNotes(setGrid(q, { steps: 16, length: 1920 }), 15, HAT)).toEqual([p.notes[1]])
  })
  it("8 bis 64 Schritte, Swing 0 bis 1, ein Schritt dauert mindestens einen Tick", () => {
    expect([1, 100, 11.6].map((steps) => setGrid(p, { steps }).grid.steps)).toEqual([8, 64, 12])
    expect([-1, 9].map((swing) => setGrid(p, { swing: swing }).grid.swing)).toEqual([0, 1])
    expect([0, -5].map((length) => setGrid(p, { length }).length)).toEqual([16, 16])
  })
  it("ein eingelesenes Raster außerhalb davon bleibt, solange niemand die Schrittzahl ändert", () => {
    expect(setGrid(muster([], 4), { swing: 0.5 }).grid).toEqual({ steps: 4, swing: 0.5 })
  })
  it("zu lang: Meldung", () => expect(() => setGrid(p, { length: MAX_TICK + 1 })).toThrow(EditError))
  it("nichts geändert: dasselbe Pattern", () => {
    for (const x of [{}, { steps: 16 }, { swing: 0, length: 1920 }, { steps: NaN, length: Infinity }]) expect(setGrid(p, x)).toBe(p)
    const kurz = muster([], 16, 1)
    expect(setGrid(kurz, {})).toBe(kurz)
  })
})
