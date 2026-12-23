import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { Note, Pattern } from "../types"
import { chordPitches, placeChord, turnChords } from "./chordTool"
import { inScale, moveInScale, SCALE_KINDS, SCALES, scaleOf, scalePitches, snapPitch, snapToScale, type Scale } from "./scales"

const C: Scale = { root: 0, kind: "major" }
const muster = (notes: Note[], length = 1920) => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] }) as unknown as Pattern
const alle = (p: Pattern) => new Set(p.notes)
const hoehen = (notes: readonly Note[]) => notes.map((n) => n[2])
const akkord = (...p: number[]) => muster(p.map((x) => [0, 480, x, 90] as Note))

describe("Tonleitern", () => {
  it("jede Leiter beginnt auf dem Grundton, steigt und bleibt in der Oktave", () => {
    for (const kind of SCALE_KINDS) {
      const s = SCALES[kind] as readonly number[]
      expect([s[0], s.every((x, i) => i === 0 || x > s[i - 1]), s[s.length - 1] < 12]).toEqual([0, true, true])
    }
  })
  it("liest die Tonart des Songs, auch frei getippt; Unbekanntes ist keine Vorgabe", () => {
    expect(["D minor", "Bb major", "F#m", "H-Moll", "c dur"].map(scaleOf)).toEqual([
      { root: 2, kind: "minor" }, { root: 10, kind: "major" }, { root: 6, kind: "minor" }, { root: 11, kind: "minor" }, C])
    expect([null, "", "quer", "G7", "C/E"].map(scaleOf)).toEqual([null, null, null, null, null])
  })
  it("rastet auf den nächsten Leiterton, bei Gleichstand auf den tieferen, nie aus dem Tonumfang", () => {
    expect([60, 61, 63, 66].map((p) => snapPitch(C, p))).toEqual([60, 60, 62, 65])
    for (const kind of SCALE_KINDS) for (let root = 0; root < 12; root++) for (const p of [0, 1, 60, 126, 127]) {
      const out = snapPitch({ root, kind }, p)
      expect(out >= 0 && out <= 127 && inScale({ root, kind }, out)).toBe(true)
    }
  })
  it("Einrasten: Leitertöne bleiben dieselben Objekte, Zusatz bleibt, nichts zu tun ist dieselbe Liste", () => {
    const p = muster([[0, 10, 60, 90], [0, 10, 61, 90, { x: 1 }] as unknown as Note])
    const e = snapToScale(p, alle(p), C)
    expect([e.notes[0] === p.notes[0], e.notes[1]]).toEqual([true, [0, 10, 60, 90, { x: 1 }]])
    expect(snapToScale({ ...p, notes: e.notes as Note[] }, e.chosen, C).notes).toBe(e.notes)
  })
  it("Stufen: C-Dur-Dreiklang wird d-Moll, leiterfremde gehen erst auf den Nachbarn", () => {
    const p = akkord(60, 64, 67)
    expect(hoehen(moveInScale(p, alle(p), C, 1).notes)).toEqual([62, 65, 69])
    const fremd = akkord(61)
    expect([1, -1, 2].map((n) => hoehen(moveInScale(fremd, alle(fremd), C, n).notes)[0])).toEqual([62, 60, 64])
    expect(moveInScale(p, alle(p), C, 0).notes).toBe(p.notes)
  })
  it("Stufen am Rand: alle halten gemeinsam an; hin und zurück ergibt den Anfang", () => {
    const p = akkord(120, 124)
    const e = moveInScale(p, alle(p), C, 99)
    expect(hoehen(e.notes)).toEqual([124, 127])
    const tief = akkord(1, 60)
    expect(hoehen(moveInScale(tief, alle(tief), C, -99).notes)).toEqual([0, 59])
    const random = seededRandom(4)
    for (let i = 0; i < 300; i++) {
      const scale = { root: Math.floor(random() * 12), kind: SCALE_KINDS[Math.floor(random() * SCALE_KINDS.length)] }
      const inside = scalePitches(scale)
      const q = akkord(...Array.from({ length: 4 }, () => inside[20 + Math.floor(random() * 20)]))
      const n = Math.floor(random() * 15) - 7
      const hin = moveInScale(q, alle(q), scale, n)
      expect(hoehen(hin.notes).every((x) => inScale(scale, x))).toBe(true)
      expect(hoehen(moveInScale({ ...q, notes: hin.notes as Note[] }, hin.chosen, scale, -n).notes)).toEqual(hoehen(q.notes))
    }
  })
})

describe("Akkorde", () => {
  it("Aufbau und Umkehrungen, die None liegt oben", () => {
    expect(chordPitches(60, { shape: "" })).toEqual([60, 64, 67])
    expect(chordPitches(60, { shape: "9" })).toEqual([60, 64, 67, 70, 74])
    expect([1, 2, 9].map((inversion) => chordPitches(60, { shape: "m", inversion }))).toEqual([[63, 67, 72], [67, 72, 75], [67, 72, 75]])
    expect(chordPitches(60, { shape: "9", inversion: 1 })).toEqual([64, 67, 70, 74, 84])
  })
  it("aus der Tonleiter: Stufe bestimmt den Akkord", () => {
    const stufe = (p: number, shape: "scale" | "scale7" = "scale", scale: Scale | null = C) => chordPitches(p, { shape, scale })
    expect([stufe(60), stufe(62), stufe(71), stufe(67, "scale7")]).toEqual([[60, 64, 67], [62, 65, 69], [71, 74, 77], [67, 71, 74, 77]])
    expect(stufe(61)).toEqual([60, 64, 67])
    expect(stufe(69, "scale", { root: 9, kind: "blues" })).toEqual([69, 72, 76])
    expect([stufe(62, "scale", null), stufe(62, "scale7", null)]).toEqual([[62, 66, 69], [62, 66, 69, 73]])
  })
  it("bleibt überall im Tonumfang, aufsteigend und mit gleichem Aufbau", () => {
    for (const shape of ["", "9", "maj7", "scale", "scale7"] as const) for (let pitch = 0; pitch <= 127; pitch++) for (const inversion of [0, 1, 2]) {
      const out = chordPitches(pitch, { shape, inversion, scale: C })
      expect(out[0] >= 0 && out[out.length - 1] <= 127 && out.every((p, i) => i === 0 || p > out[i - 1])).toBe(true)
    }
    expect(chordPitches(125, { shape: "" })).toEqual([113, 117, 120])
  })
  it("setzen: vorhandene Töne bleiben, der ganze Akkord ist ausgewählt; hinter dem Pattern nichts", () => {
    const p = muster([[480, 100, 64, 50]])
    const e = placeChord(p, { tick: 480, length: 240, velocity: 100 }, [60, 64, 67])
    expect([hoehen(e.notes), e.notes[0] === p.notes[0], hoehen([...e.chosen])]).toEqual([[64, 60, 67], true, [60, 64, 67]])
    expect(placeChord(p, { tick: 1920, length: 240, velocity: 100 }, [60]).notes).toBe(p.notes)
  })
  it("umkehren: hin und zurück gleich, verdoppelter Grundton fällt nicht auf sein Gegenstück", () => {
    const p = akkord(60, 64, 67)
    const hin = turnChords(p, alle(p), 1)
    expect(hoehen(hin.notes)).toEqual([72, 64, 67])
    expect(hoehen(turnChords({ ...p, notes: hin.notes as Note[] }, hin.chosen, -1).notes)).toEqual([60, 64, 67])
    const voll = akkord(48, 52, 55, 60)
    expect(hoehen(turnChords(voll, alle(voll), 1).notes)).toEqual([72, 52, 55, 60])
    expect(hoehen(turnChords(p, alle(p), -1).notes)).toEqual([60, 64, 55])
  })
  it("umkehren: jeder Akkord für sich, einzelne Töne und Randlagen bleiben", () => {
    const p = muster([[0, 10, 60, 90], [5, 10, 64, 90], [480, 10, 50, 90], [960, 10, 120, 90], [960, 10, 125, 90]])
    expect(hoehen(turnChords(p, alle(p), 1).notes)).toEqual([72, 64, 50, 120, 125])
    expect(hoehen(turnChords(p, new Set(), 1).notes)).toEqual(hoehen(p.notes))
  })
})
