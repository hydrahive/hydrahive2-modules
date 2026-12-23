// Noten umrechnen: Tonhöhe, Richtung, Längen, Doppelte. Zufallstest und Tempo stehen in noteTools.test.ts.
import { describe, expect, it } from "vitest"
import type { Note, Pattern } from "../types"
import type { NoteEdit, NoteSet, NoteTool } from "./noteList"
import { CHORD_TICKS, equalLengths, invertNotes, legatoNotes, mirrorNotes, removeDoubles, transposeNotes } from "./noteTransform"

const muster = (...notes: Note[]): Pattern => ({ name: "", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes, events: [] })
const wahl = (p: Pattern, ...stellen: number[]) => new Set(stellen.map((i) => p.notes[i]))
const alle = (p: Pattern) => new Set(p.notes)
const nach = (p: Pattern, e: NoteEdit): Pattern => ({ ...p, notes: [...e.notes] })
const gleich = (e: NoteEdit, p: Pattern, chosen: NoteSet) => {
  expect(e.notes).toBe(p.notes)
  expect(e.chosen).toBe(chosen)
}
const P = muster([0, 240, 60, 90], [480, 480, 64, 80, { p: 0.5 }], [600, 480, 64, 70], [1800, 400, 67, 100])

describe("Tonhöhe", () => {
  it("transponiert die Gruppe, am Rand hält sie zusammen an", () => {
    const e = transposeNotes(P, wahl(P, 0, 1), 12)
    expect(e.notes).toEqual([[0, 240, 72, 90], [480, 480, 76, 80, { p: 0.5 }], [600, 480, 64, 70], [1800, 400, 67, 100]])
    expect([e.notes[2] === P.notes[2], e.chosen.has(e.notes[0]), e.chosen.size]).toEqual([true, true, 2])
    expect(transposeNotes(P, wahl(P, 0, 3), 90).notes.map((n) => n[2])).toEqual([120, 64, 64, 127])
    expect(transposeNotes(P, wahl(P, 0, 3), -90).notes.map((n) => n[2])).toEqual([0, 64, 64, 7])
  })
  it("am Anschlag ändert sich nichts", () => {
    const p = muster([0, 9, 127, 9], [9, 9, 0, 9]), c = alle(p)
    gleich(transposeNotes(p, c, 5), p, c)
    gleich(transposeNotes(p, c, -5), p, c)
  })
  it("kehrt um die Mitte um, zweimal ergibt das Alte", () => {
    const e = invertNotes(P, alle(P))
    expect(e.notes.map((n) => n[2])).toEqual([67, 63, 63, 60])
    expect(e.notes[1]).toEqual([480, 480, 63, 80, { p: 0.5 }])
    expect(invertNotes(nach(P, e), e.chosen).notes).toEqual(P.notes)
    const rand = muster([0, 9, 0, 9], [9, 9, 127, 9])
    expect(invertNotes(rand, alle(rand)).notes.map((n) => n[2])).toEqual([127, 0])
  })
  it("ein Ton auf der Mitte bleibt dasselbe Objekt", () => {
    const p = muster([0, 9, 60, 9], [9, 9, 62, 9], [18, 9, 64, 9])
    expect(invertNotes(p, alle(p)).notes[1]).toBe(p.notes[1])
    const c = wahl(P, 1, 2)
    gleich(invertNotes(P, c), P, c)
  })
})

describe("Spiegeln in der Zeit", () => {
  it("dreht innerhalb der Auswahl um, zweimal ergibt das Alte", () => {
    const e = mirrorNotes(P, wahl(P, 0, 1, 2))
    expect(e.notes).toEqual([[840, 240, 60, 90], [120, 480, 64, 80, { p: 0.5 }], [0, 480, 64, 70], [1800, 400, 67, 100]])
    expect(e.notes[3]).toBe(P.notes[3])
    expect(mirrorNotes(nach(P, e), e.chosen).notes).toEqual(P.notes)
  })
  it("eine Note über das Pattern-Ende hinaus schiebt keine andere hinaus", () => {
    expect(mirrorNotes(P, wahl(P, 0, 3)).notes.map((n) => [n[0], n[1]])).toEqual([[1680, 240], [480, 480], [600, 480], [0, 400]])
    const p = muster([0, 1, 60, 90], [1919, 9999, 60, 90])
    expect(mirrorNotes(p, alle(p)).notes.map((n) => n[0])).toEqual([1919, 0])
  })
  it("eine einzelne Note bleibt liegen", () => {
    for (const i of [0, 3]) {
      const c = wahl(P, i)
      gleich(mirrorNotes(P, c), P, c)
    }
  })
})

describe("Längen", () => {
  it("Legato füllt Lücken und kürzt Überlappungen, die letzte bleibt", () => {
    const e = legatoNotes(P, alle(P))
    expect(e.notes).toEqual([[0, 480, 60, 90], [480, 120, 64, 80, { p: 0.5 }], [600, 1200, 64, 70], [1800, 400, 67, 100]])
    expect(e.notes[3]).toBe(P.notes[3])
  })
  it("Legato zählt nur gewählte Noten", () => {
    expect(legatoNotes(P, wahl(P, 0, 2)).notes.map((n) => n[1])).toEqual([600, 480, 480, 400])
  })
  it("Akkorde bleiben zusammen, auch leicht versetzt gespielt", () => {
    const p = muster([484, 50, 67, 90], [0, 100, 60, 90], [0, 50, 64, 90], [7, 10, 67, 90], [480, 100, 60, 90])
    expect(legatoNotes(p, alle(p)).notes.map((n) => [n[0], n[1]])).toEqual([[484, 50], [0, 480], [0, 480], [7, 473], [480, 100]])
  })
  it("ein schneller Lauf ist kein Akkord", () => {
    const p = muster(...[0, 1, 2, 3].map((i): Note => [i * CHORD_TICKS, 5, 60 + i, 90]))
    expect(legatoNotes(p, alle(p)).notes.map((n) => n[1])).toEqual([20, 20, 20, 5])
  })
  it("ein einzelner Akkord bleibt unverändert", () => {
    const p = muster([0, 100, 60, 90], [0, 50, 64, 90]), c = alle(p)
    gleich(legatoNotes(p, c), p, c)
  })
  it("gleicht Längen an, mindestens 1 Tick", () => {
    const e = equalLengths(P, wahl(P, 0, 1, 3), 240)
    expect(e.notes.map((n) => n[1])).toEqual([240, 240, 480, 240])
    expect([e.notes[0] === P.notes[0], e.notes[1][4]]).toEqual([true, { p: 0.5 }])
    expect(equalLengths(P, alle(P), -5).notes.every((n) => n[1] === 1)).toBe(true)
    const c = alle(P)
    gleich(equalLengths(P, c, NaN), P, c)
  })
})

describe("Doppelte entfernen", () => {
  it("die längere bleibt, bei gleicher Länge die lautere, sonst die erste", () => {
    const p = muster([0, 100, 60, 120], [0, 200, 60, 10, { r: 2 }], [5, 100, 60, 1], [9, 50, 60, 10], [9, 50, 60, 20], [9, 50, 61, 5], [20, 7, 60, 7], [20, 7, 60, 7])
    const e = removeDoubles(p, alle(p))
    expect(e.notes.map((n) => p.notes.indexOf(n))).toEqual([1, 2, 4, 5, 6])
    expect(e.chosen.size).toBe(5)
  })
  it("nicht gewählte Doppelte bleiben, ohne Doppelte ändert sich nichts", () => {
    const p = muster([0, 100, 60, 90], [0, 100, 60, 90]), c = wahl(p, 0), d = alle(P)
    gleich(removeDoubles(p, c), p, c)
    gleich(removeDoubles(P, d), P, d)
  })
})

const KEINE_AUSWAHL: Record<string, NoteTool> = {
  transponieren: (p, c) => transposeNotes(p, c, 5), umkehren: invertNotes, spiegeln: mirrorNotes, legato: legatoNotes,
  angleichen: (p, c) => equalLengths(p, c, 77), doppelte: removeDoubles,
}
it.each(Object.entries(KEINE_AUSWAHL))("leere Auswahl ändert nichts: %s", (_, werkzeug) => {
  const leer = new Set<Note>()
  gleich(werkzeug(P, leer), P, leer)
  const ohne = muster()
  gleich(werkzeug(ohne, leer), ohne, leer)
})
