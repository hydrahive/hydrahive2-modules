// Noten bearbeiten: Ränder, Gruppen, Zusätze und welche Objekte dieselben bleiben.
import { describe, expect, it } from "vitest"
import type { Note, Pattern } from "../types"
import { LIMITS } from "./limits"
import { addNote, type BrushStroke, brushNotes, eraseNotes, glueNotes, moveNotes, resizeNotes, splitNotes } from "./noteEdits"
import type { NoteEdit } from "./noteList"

const muster = (...notes: Note[]): Pattern => ({ name: "", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes, events: [] })
const wahl = (p: Pattern, ...stellen: number[]) => new Set(stellen.map((i) => p.notes[i]))
const gewaehlt = (e: NoteEdit) => e.notes.filter((n) => e.chosen.has(n))
/** Nichts geändert: dieselbe Liste, dieselbe Auswahl */
const gleich = (e: NoteEdit, p: Pattern, chosen: ReadonlySet<Note>) => {
  expect(e.notes).toBe(p.notes)
  expect(e.chosen).toBe(chosen)
}
/** Anfang, Zusatz, überlappender gleicher Ton, Note über das Pattern-Ende hinaus */
const P = muster([0, 240, 60, 90], [480, 480, 64, 80, { p: 0.5 }], [600, 480, 64, 70], [1800, 400, 67, 100])

describe("Zeichnen und Löschen", () => {
  it("setzt eine Note und wählt sie aus", () => {
    const e = addNote(P, [960, 120, 62, 99, { r: 2 }])
    expect(e.notes.at(-1)).toEqual([960, 120, 62, 99, { r: 2 }])
    expect(e.notes.slice(0, 4).every((n, i) => n === P.notes[i])).toBe(true)
    expect(gewaehlt(e)).toEqual([[960, 120, 62, 99, { r: 2 }]])
    expect(P.notes).toHaveLength(4)
  })
  it("rundet, hält Länge und Anschlag im Bereich", () => {
    expect(addNote(P, [959.6, 0, 62, 0]).notes.at(-1)).toEqual([960, 1, 62, 1])
    expect(addNote(P, [-0.4, 9, -0.4, 9]).notes.at(-1)).toEqual([0, 9, 0, 9])
    expect(addNote(P, [1919, 5000, 127, 200]).notes.at(-1)).toEqual([1919, 5000, 127, 127])
  })
  it("außerhalb geschieht nichts, auf demselben Ton wird der vorhandene ausgewählt", () => {
    for (const n of [[-1, 9, 60, 9], [1920, 9, 60, 9], [0, 9, 128, 9], [0, 9, -1, 9], [NaN, 9, 60, 9]] as Note[]) {
      const e = addNote(P, n)
      expect([e.notes === P.notes, e.chosen.size]).toEqual([true, 0])
    }
    const e = addNote(P, [0, 999, 60, 1])
    expect([e.notes === P.notes, e.chosen.has(P.notes[0]), e.chosen.size]).toEqual([true, true, 1])
  })
  it("löscht nur die gewählten", () => {
    const e = eraseNotes(P, wahl(P, 1, 3))
    expect([e.notes.length, e.notes[0] === P.notes[0], e.notes[1] === P.notes[2], e.chosen.size]).toEqual([2, true, true, 0])
  })
})

describe("Verschieben", () => {
  it("verschiebt die Gruppe, der Rest bleibt unberührt, Zusätze bleiben", () => {
    const e = moveNotes(P, wahl(P, 1, 2), { ticks: 120, pitch: -2 })
    expect(e.notes).toEqual([[0, 240, 60, 90], [600, 480, 62, 80, { p: 0.5 }], [720, 480, 62, 70], [1800, 400, 67, 100]])
    expect([e.notes[0] === P.notes[0], e.notes[3] === P.notes[3]]).toEqual([true, true])
    expect(gewaehlt(e)).toEqual([e.notes[1], e.notes[2]])
  })
  it("hält am Pattern-Anfang und -Ende zusammen an", () => {
    expect(moveNotes(P, wahl(P, 1, 2), { ticks: -9999, pitch: 0 }).notes.map((n) => n[0])).toEqual([0, 0, 120, 1800])
    expect(moveNotes(P, wahl(P, 1, 3), { ticks: 9999, pitch: 0 }).notes.map((n) => n[0])).toEqual([0, 599, 600, 1919])
  })
  it("hält bei Ton 0 und 127 zusammen an, die Zeit läuft weiter", () => {
    expect(moveNotes(P, wahl(P, 0, 3), { ticks: 10, pitch: 100 }).notes.map((n) => [n[0], n[2]])).toEqual([[10, 120], [480, 64], [600, 64], [1810, 127]])
    expect(moveNotes(P, wahl(P, 0, 3), { ticks: 0, pitch: -100 }).notes.map((n) => n[2])).toEqual([0, 64, 64, 7])
  })
  it("kopiert: Originale bleiben dieselben Objekte, gewählt sind die Kopien", () => {
    const e = moveNotes(P, wahl(P, 0, 1), { ticks: 240, pitch: 12 }, true)
    expect(P.notes.every((n, i) => e.notes[i] === n)).toBe(true)
    expect(gewaehlt(e)).toEqual([[240, 240, 72, 90], [720, 480, 76, 80, { p: 0.5 }]])
  })
  it("ohne Weg ändert sich nichts, auch nicht als Kopie", () => {
    const c = wahl(P, 0, 1)
    for (const copy of [false, true]) {
      gleich(moveNotes(P, c, { ticks: 0, pitch: 0 }, copy), P, c)
      gleich(moveNotes(P, c, { ticks: -50, pitch: 0 }, copy), P, c)
      gleich(moveNotes(P, c, { ticks: NaN, pitch: NaN }, copy), P, c)
    }
  })
})

describe("Länge ziehen", () => {
  it("zieht das Ende, auch über das Pattern hinaus", () => {
    expect(resizeNotes(P, wahl(P, 1, 3), 1000, "end").notes.map((n) => n[1])).toEqual([240, 1480, 480, 1400])
  })
  it("die kürzeste Note hält die Gruppe an", () => {
    expect(resizeNotes(P, wahl(P, 0, 1), -9999, "end", 60).notes.map((n) => n[1])).toEqual([60, 300, 480, 400])
    expect(resizeNotes(P, wahl(P, 0, 1), 9999, "start", 60).notes.map((n) => [n[0], n[1]])).toEqual([[180, 60], [660, 300], [600, 480], [1800, 400]])
  })
  it("Noten unter der Mindestlänge werden nicht kürzer, aber länger", () => {
    const p = muster([0, 10, 60, 90]), c = wahl(p, 0)
    gleich(resizeNotes(p, c, -5, "end", 60), p, c)
    expect(resizeNotes(p, c, 5, "end", 60).notes[0][1]).toBe(15)
  })
  it("zieht den Anfang, das Ende bleibt; Pattern-Anfang und -Ende halten an", () => {
    expect(resizeNotes(P, wahl(P, 1, 2), -9999, "start").notes.map((n) => [n[0], n[1]])).toEqual([[0, 240], [0, 960], [120, 960], [1800, 400]])
    expect(resizeNotes(P, wahl(P, 3), 9999, "start").notes[3]).toEqual([1919, 281, 67, 100])
  })
})

describe("Teilen und Kleben", () => {
  it("teilt nur Noten, in denen die Stelle liegt; beide Hälften behalten den Zusatz", () => {
    const e = splitNotes(P, wahl(P, 0, 1), 700)
    expect(e.notes).toEqual([[0, 240, 60, 90], [480, 220, 64, 80, { p: 0.5 }], [700, 260, 64, 80, { p: 0.5 }], [600, 480, 64, 70], [1800, 400, 67, 100]])
    expect([e.notes[0] === P.notes[0], e.chosen.size]).toEqual([true, 3])
  })
  it("an Anfang und Ende einer Note und hinter dem Pattern wird nicht geteilt", () => {
    const c = wahl(P, 0, 1, 2, 3)
    for (const tick of [0, 240, 480, 1920, 2000, -5, NaN]) gleich(splitNotes(P, c, tick), P, c)
    expect(splitNotes(P, c, 1919).notes).toHaveLength(5)
  })
  it("Kleben macht Teilen rückgängig", () => {
    const t = splitNotes(P, wahl(P, 1), 700)
    expect(glueNotes({ ...P, notes: [...t.notes] }, t.chosen).notes).toEqual(P.notes)
  })
  it("klebt je Tonhöhe, über Lücken und Überlappungen, mit Anschlag und Zusatz der ersten", () => {
    const p = muster([900, 100, 60, 10], [0, 100, 60, 90, { r: 3 }], [50, 400, 62, 20], [300, 100, 60, 50], [100, 100, 62, 99])
    const e = glueNotes(p, wahl(p, 0, 1, 2, 3, 4))
    expect(e.notes).toEqual([[0, 1000, 60, 90, { r: 3 }], [50, 400, 62, 20]])
    expect([e.notes[1] === p.notes[2], e.chosen.size]).toEqual([true, 2])
  })
  it("bei gleichem Anfang zählt die längere, nicht Gewählte bleiben liegen", () => {
    const p = muster([0, 100, 60, 90], [0, 200, 60, 50], [250, 10, 60, 1], [300, 100, 60, 70])
    const e = glueNotes(p, wahl(p, 0, 1, 3))
    expect(e.notes).toEqual([[0, 400, 60, 50], [250, 10, 60, 1]])
    expect(e.notes[1]).toBe(p.notes[2])
  })
  it("verschiedene Tonhöhen bleiben, wie sie sind", () => {
    const c = wahl(P, 0, 1, 3)
    gleich(glueNotes(P, c), P, c)
  })
})

describe("Pinsel", () => {
  const strich = (from: number, to: number, mehr: Partial<BrushStroke> = {}): BrushStroke => ({ from, to, pitch: 60, step: 240, length: 200, velocity: 90, ...mehr })
  const anfaenge = (e: NoteEdit) => gewaehlt(e).map((n) => n[0]).sort((a, b) => a - b)
  const leer = muster()
  it("malt nach rechts und links jedes berührte Feld", () => {
    expect(brushNotes(leer, strich(480, 960)).notes).toEqual([[480, 200, 60, 90], [720, 200, 60, 90]])
    expect(anfaenge(brushNotes(leer, strich(480, 961)))).toEqual([480, 720, 960])
    expect(anfaenge(brushNotes(leer, strich(480, 100)))).toEqual([0, 240, 480])
    expect(anfaenge(brushNotes(leer, strich(480, 240)))).toEqual([240, 480])
  })
  it("ein Klick malt ein Feld", () => expect(anfaenge(brushNotes(leer, strich(480, 480)))).toEqual([480]))
  it("bleibt im Pattern", () => {
    expect(anfaenge(brushNotes(leer, strich(1440, 99999)))).toEqual([1440, 1680])
    expect(anfaenge(brushNotes(leer, strich(100, -99999)))).toEqual([100])
    expect(brushNotes(leer, strich(1920, 1920)).notes).toBe(leer.notes)
    expect(brushNotes(leer, strich(0, 480, { pitch: 128 })).notes).toBe(leer.notes)
  })
  it("doppelt vorhandene Noten nicht und fasst sie nicht an", () => {
    const p = muster([240, 50, 60, 10], [480, 50, 61, 10])
    const e = brushNotes(p, strich(0, 720))
    expect(anfaenge(e)).toEqual([0, 480])
    expect([e.notes[0] === p.notes[0], e.notes[1] === p.notes[1]]).toEqual([true, true])
    const wieder = { ...p, notes: [...e.notes] }
    expect(brushNotes(wieder, strich(0, 720)).notes).toBe(wieder.notes)
  })
  it("ein riesiger Strich wird abgelehnt, bevor er Speicher kostet", () => {
    expect(() => brushNotes({ ...leer, length: 1e9 }, strich(0, 1e9, { step: 1 }))).toThrow("Noten")
    expect(brushNotes({ ...leer, length: LIMITS.notes }, strich(0, 1e9, { step: 1 })).notes).toHaveLength(LIMITS.notes)
  })
})

it("leere Auswahl und verschwundene Noten ändern nichts", () => {
  const leer = new Set<Note>(), fremd = new Set<Note>([[0, 240, 60, 90]])
  for (const f of [
    eraseNotes, glueNotes,
    (p: Pattern, c: ReadonlySet<Note>) => moveNotes(p, c, { ticks: 9, pitch: 1 }),
    (p: Pattern, c: ReadonlySet<Note>) => moveNotes(p, c, { ticks: 9, pitch: 1 }, true),
    (p: Pattern, c: ReadonlySet<Note>) => resizeNotes(p, c, 9, "end"),
    (p: Pattern, c: ReadonlySet<Note>) => resizeNotes(p, c, 9, "start"),
    (p: Pattern, c: ReadonlySet<Note>) => splitNotes(p, c, 100),
  ]) {
    gleich(f(P, leer), P, leer)
    const e = f(P, fremd)
    expect([e.notes === P.notes, e.chosen.size]).toEqual([true, 0])
  }
})
