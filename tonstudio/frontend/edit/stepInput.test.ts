import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { Note, Pattern } from "../types"
import { arpeggiateNotes } from "./arpeggio"
import { stepBack, stepCursor, stepNotes, stepRest, stepTie, type StepCursor, type StepEdit } from "./stepInput"

const muster = (notes: readonly Note[] = [], length = 1920): Pattern =>
  ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes: notes as Note[], events: [] })

type Schritt = (p: Pattern, c: StepCursor) => StepEdit
const ton = (...pitches: number[]): Schritt => (p, c) => stepNotes(p, c, { pitches, step: 240, velocity: 90 })
const pause: Schritt = (p, c) => stepRest(p, c, 240)
const bogen: Schritt = (p, c) => stepTie(p, c, 240)
const zurueck: Schritt = stepBack
/** Führt Eingaben nacheinander aus und liefert das letzte Ergebnis. */
function spiele(p: Pattern, start: number, ...schritte: Schritt[]): StepEdit {
  let e: StepEdit = { notes: p.notes, chosen: new Set(), cursor: stepCursor(start), accepted: true, full: false }
  for (const s of schritte) e = s({ ...p, notes: e.notes as Note[] }, e.cursor)
  return e
}

describe("Eingeben", () => {
  it("Töne, Akkord und Pause, die Stelle wandert mit", () => {
    const e = spiele(muster(), 480, ton(60), pause, ton(64, 67, 64))
    expect(e.notes).toEqual([[480, 240, 60, 90], [960, 240, 64, 90], [960, 240, 67, 90]])
    expect([e.cursor.tick, e.accepted, e.full, [...e.chosen]]).toEqual([1200, true, false, e.notes.slice(1)])
  })
  it("vorhandene Noten bleiben dieselben Objekte, auch an der Schreibstelle", () => {
    const a: Note = [0, 480, 48, 70], p = muster([a])
    const e = spiele(p, 0, ton(60))
    expect([e.notes[0] === a, e.notes.length, p.notes.length]).toEqual([true, 2, 1])
  })
  it("derselbe Ton an derselben Stelle: neue Länge und Anschlag, der Zusatz bleibt", () => {
    const extra = { r: 3 }
    const e = spiele(muster([[0, 999, 60, 10, extra], [0, 5, 60, 20]]), 0, ton(60))
    expect(e.notes).toEqual([[0, 240, 60, 90, extra]])
    const gleich = muster([[0, 240, 60, 90]])
    expect(spiele(gleich, 0, ton(60)).notes).toBe(gleich.notes)
  })
  it("Tonhöhe und Anschlag bleiben im gültigen Bereich", () => {
    const e = stepNotes(muster(), stepCursor(0), { pitches: [-1, 0, 127, 128, NaN], step: 240, velocity: 500 })
    expect(e.notes).toEqual([[0, 240, 0, 127], [0, 240, 127, 127]])
  })
  it("ungültige Eingaben ändern weder Noten noch Stelle", () => {
    const p = muster([[0, 1, 1, 1]]), c = stepCursor(240)
    for (const e of [stepNotes(p, c, { pitches: [], step: 240, velocity: 90 }), stepNotes(p, c, { pitches: [200], step: 240, velocity: 90 }),
      stepNotes(p, c, { pitches: [60], step: NaN, velocity: 90 }), stepRest(p, c, NaN), stepTie(p, c, 240), stepBack(p, c)]) {
      expect([e.notes === p.notes, e.cursor === c, e.accepted, e.full]).toEqual([true, true, false, false])
    }
    expect([stepCursor(-5).tick, stepCursor(NaN).tick]).toEqual([0, 0])
  })
})

describe("Bindebogen", () => {
  it("verlängert die letzte Eingabe, mehrfach und als Akkord", () => {
    const e = spiele(muster(), 0, ton(60), ton(64, 67), bogen, bogen)
    expect(e.notes).toEqual([[0, 240, 60, 90], [240, 720, 64, 90], [240, 720, 67, 90]])
    expect([e.cursor.tick, [...e.chosen]]).toEqual([960, e.notes.slice(1)])
  })
  it("nach einer Pause gibt es nichts zu verlängern", () => {
    const e = spiele(muster(), 0, ton(60), pause, bogen)
    expect([e.accepted, e.full, e.cursor.tick, e.notes]).toEqual([false, false, 480, [[0, 240, 60, 90]]])
  })
  it("andere Schrittlänge: bis zur neuen Stelle", () => {
    const e = spiele(muster(), 0, ton(60), (p, c) => stepTie(p, c, 120))
    expect([e.notes, e.cursor.tick]).toEqual([[[0, 360, 60, 90]], 360])
  })
})

describe("Zurück", () => {
  it("löscht Eingabe für Eingabe, auch Pause und Bindebogen", () => {
    const alle = [ton(60), bogen, pause, ton(62)]
    const nach = (n: number) => { const e = spiele(muster(), 0, ...alle, ...Array<Schritt>(n).fill(zurueck)); return [e.cursor.tick, e.notes] }
    expect([1, 2, 3, 4].map(nach)).toEqual([[720, [[0, 480, 60, 90]]], [480, [[0, 480, 60, 90]]], [240, [[0, 240, 60, 90]]], [0, []]])
    expect(spiele(muster(), 0, ton(60), zurueck, zurueck).accepted).toBe(false)
  })
  it("danach lässt sich die Eingabe davor weiter binden", () => {
    expect(spiele(muster(), 0, ton(60), ton(62), zurueck, bogen).notes).toEqual([[0, 480, 60, 90]])
  })
  it("überschriebene Noten kommen als dieselben Objekte wieder", () => {
    const a: Note = [0, 999, 60, 10, { p: 0.5 }]
    const e = spiele(muster([a]), 0, ton(60, 64), bogen, zurueck, zurueck)
    expect([e.notes.length, e.notes[0] === a]).toEqual([1, true])
  })
  it("inzwischen anders bearbeitete Noten bleiben liegen", () => {
    const e = spiele(muster(), 0, ton(60, 64))
    const verschoben: Note = [0, 240, 61, 90]
    const z = stepBack(muster([verschoben, e.notes[1]]), e.cursor)
    expect([z.notes, z.notes[0] === verschoben, z.cursor.tick]).toEqual([[verschoben], true, 0])
    const b = stepTie(muster([verschoben]), e.cursor, 240)
    expect([b.accepted, b.notes]).toEqual([false, [verschoben]])
  })
  it("steht die Schreibstelle vor dem letzten Ton, verlängert der Bindebogen nichts", () => {
    const e = spiele(muster(), 1440, ton(60))
    const b = stepTie(muster(e.notes as Note[]), { ...e.cursor, tick: 960 }, 240)
    expect([b.accepted, b.notes]).toEqual([false, e.notes])
  })
})

describe("Pattern-Ende", () => {
  it("hält an und meldet es, das Pattern bleibt gleich lang", () => {
    const p = muster([], 480)
    const voll = spiele(p, 0, ton(60), ton(62))
    expect([voll.accepted, voll.full, voll.cursor.tick]).toEqual([true, true, 480])
    for (const s of [ton(64), pause, bogen]) {
      const e = spiele(p, 0, ton(60), ton(62), s)
      expect([e.accepted, e.full, e.cursor.tick, e.notes, p.length]).toEqual([false, true, 480, voll.notes, 480])
    }
    const weiter = spiele(p, 0, ton(60), ton(62), ton(64), zurueck)
    expect([weiter.full, weiter.cursor.tick, weiter.notes]).toEqual([false, 240, [[0, 240, 60, 90]]])
  })
  it("der letzte Schritt und ein Bindebogen werden am Ende gekürzt", () => {
    expect(spiele(muster([], 300), 0, ton(60), ton(62)).notes).toEqual([[0, 240, 60, 90], [240, 60, 62, 90]])
    expect(spiele(muster([], 300), 0, ton(60), bogen).notes).toEqual([[0, 300, 60, 90]])
  })
  it("eine Stelle hinter dem Ende nimmt nichts an", () => {
    expect([spiele(muster(), 5000, ton(60)).full, spiele(muster(), 5000, ton(60)).notes]).toEqual([true, []])
  })
})

it("Zufall: Zurück stellt jeden Stand davor genau wieder her (500 Folgen)", () => {
  const w = seededRandom(4), bis = (n: number) => Math.floor(w() * n)
  for (let i = 0; i < 500; i++) {
    const length = 1 + bis(1500)
    const p = muster(Array.from({ length: bis(12) }, (_, s): Note => [bis(8) * 60, 1 + bis(300), 60 + bis(4), 1 + bis(127), { s }]).filter((n) => n[0] < length), length)
    let e = spiele(p, bis(4) * 60)
    const staende = [e]
    for (let k = 0; k < 12; k++) {
      const step = 60 * (1 + bis(4)), jetzt = { ...p, notes: e.notes as Note[] }
      const n = [() => stepNotes(jetzt, e.cursor, { pitches: [60 + bis(4), 60 + bis(4)], step, velocity: bis(140) }), () => stepRest(jetzt, e.cursor, step), () => stepTie(jetzt, e.cursor, step)][bis(3)]()
      expect(n.accepted ? n.cursor.tick > e.cursor.tick && n.cursor.tick <= length : n.notes === e.notes && n.cursor === e.cursor).toBe(true)
      expect([...n.chosen].every((x) => n.notes.includes(x) && x[0] + x[1] === n.cursor.tick)).toBe(true)
      expect(n.notes.every((x) => x[0] < length && x[1] >= 1 && x[3] >= 1 && x[3] <= 127)).toBe(true)
      if (n.accepted) staende.push(n)
      e = n
    }
    while (staende.length > 1) {
      staende.pop()
      const soll = staende[staende.length - 1]
      e = stepBack({ ...p, notes: e.notes as Note[] }, e.cursor)
      expect([e.cursor, new Set(e.notes)]).toEqual([soll.cursor, new Set(soll.notes)])
      expect(soll.notes.every((x) => e.notes.includes(x)) && e.notes.length === soll.notes.length).toBe(true)
    }
  }
})

it("15.000 Noten: Schritt-Eingabe unter 16 ms, Arpeggio (einmal je Klick) unter 60 ms", () => {
  const w = seededRandom(3), length = 1920 * 200, bis = (n: number) => Math.floor(w() * n)
  const zufaellig = muster(Array.from({ length: 15_000 }, (): Note => [bis(length), 1 + bis(400), bis(128), 1 + bis(127)]), length)
  const akkorde = muster(Array.from({ length: 15_000 }, (_, i): Note => [Math.floor(i / 5) * 120, 120, 40 + (i % 5) * 4, 90]), length)
  const e = stepNotes(zufaellig, stepCursor(0), { pitches: [60, 64, 67], step: 120, velocity: 90 })
  const danach = { ...zufaellig, notes: e.notes as Note[] }
  // Der schnellste von zehn Läufen: Gemessen wird die Rechnung, nicht was sonst auf dem Rechner läuft.
  const dauer = (lauf: () => unknown) => Math.min(...Array.from({ length: 10 }, () => {
    const von = performance.now()
    lauf()
    return performance.now() - von
  }))
  const arp = (p: Pattern) => { const alle = new Set(p.notes); return () => arpeggiateNotes(p, alle, { mode: "updown", step: 60, gate: 0.8, octaves: 2 }) }
  expect(dauer(arp(akkorde)), "Akkorde").toBeLessThan(60)
  expect(dauer(arp(zufaellig)), "zufällige Noten").toBeLessThan(60)
  const zeiten = {
    stepNotes: dauer(() => stepNotes(danach, e.cursor, { pitches: [60, 64, 67], step: 120, velocity: 90 })),
    stepTie: dauer(() => stepTie(danach, e.cursor, 120)), stepBack: dauer(() => stepBack(danach, e.cursor)),
  }
  for (const [name, ms] of Object.entries(zeiten)) expect(ms, name).toBeLessThan(16)
})
