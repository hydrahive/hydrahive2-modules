// Leiste des Beatcomputers ohne Browser: Werte je Schritt lesen, zeichnen und zurücksetzen.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { Note, Pattern, Song } from "../../types"
import { useStudio } from "../store"
import { LaneStroke } from "./beatActions"
import { fromHeight, LANE_KINDS, laneValues, maxShift, shownValue, toHeight, type LaneKind } from "./laneModel"

const HAT = 42
const muster = (notes: Note[], steps = 16): Pattern => ({ name: "B", kind: "drums", length: 1920, grid: { steps, swing: 0 }, notes, events: [] })
const s = () => useStudio.getState()
const p = () => s().song!.patterns.p
const strich = (kind: LaneKind) => new LaneStroke("p", p(), HAT, kind)
const werte = (kind: LaneKind) => laneValues(p(), HAT, kind).slice(0, 6)

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  // Schritt 0, 1, 2 und 4 besetzt, auf 4 zwei Noten, dazu eine fremde Zeile
  const song = { id: "s1", title: "T", version: 1, tempo_map: [], signature_map: [], chords: [], sections: [], tracks: [],
    patterns: { p: muster([[0, 120, HAT, 100], [120, 120, HAT, 100, { p: 0.5 }], [240, 120, HAT, 100], [480, 60, HAT, 100], [500, 60, HAT, 50], [0, 120, 36, 90]]) } }
  await s().adopt("p1", song as unknown as Song)
})

describe("Leiste", () => {
  it("liest die lauteste Note je Schritt, leere Schritte haben keinen Wert", () => {
    expect(werte("velocity")).toEqual([100, 100, 100, null, 100, null])
    expect(werte("chance")).toEqual([1, 0.5, 1, null, 1, null])
    expect([werte("roll")[0], werte("shift")[0]]).toEqual([1, 0])
  })
  it("Höhe und Wert passen zusammen, die Verschiebung reicht einen halben Schritt weit", () => {
    const m = muster([])
    expect(LANE_KINDS.map((k) => [0, 0.5, 1].map((h) => fromHeight(m, k, h)))).toEqual([[1, 64, 127], [0, 0.5, 1], [1, 5, 8], [-60, 0, 60]])
    for (const k of LANE_KINDS) for (const h of [-1, 0, 0.2, 0.7, 1, 2]) { const v = fromHeight(m, k, h); expect(fromHeight(m, k, toHeight(m, k, v))).toBe(v) }
    expect([maxShift(muster([], 64)), fromHeight(m, "shift", 0.53), toHeight(m, "shift", 500)]).toEqual([15, 0, 1])
  })
  it("Anzeige der Werte", () => {
    expect([shownValue("velocity", 90), shownValue("chance", 0.999), shownValue("chance", 0.001), shownValue("chance", 1), shownValue("roll", 3), shownValue("shift", -12), shownValue("shift", 0)])
      .toEqual(["90", "99 %", "1 %", "100 %", "3×", "−12 Ticks", "0 Ticks"])
  })
  it.each([
    ["velocity", 20, 100, [20, 40, 60, null, 100, null]], ["chance", 0, 1, [0, 0.25, 0.5, null, 1, null]],
    ["roll", 1, 5, [1, 2, 3, null, 5, null]], ["shift", -40, 40, [-40, -20, 0, null, 40, null]],
  ] as const)("%s: eine Linie über mehrere Säulen ist ein Schritt, leere Felder bleiben leer", (kind, von, bis, soll) => {
    const vorher = p().notes
    const a = strich(kind)
    a.press(0, von); a.to(4, bis)
    expect(werte(kind)).toEqual(soll)
    expect(p().notes).toHaveLength(vorher.length)
    expect(p().notes[5]).toBe(vorher[5])
    expect(s().past.map((x) => x.label)).toEqual([`beat_${kind}`])
    s().undo()
    expect(p().notes).toEqual(vorher)
  })
  it("mehrere Noten in einem Feld: Anschlag im Verhältnis, auch nach einem Umweg ganz unten, der Rest für alle", () => {
    const feld = () => p().notes.filter((n) => n[2] === HAT && n[0] >= 480)
    const a = strich("velocity")
    a.press(4, 1); a.to(4, 80)
    expect(feld().map((n) => n[3])).toEqual([80, 40])
    strich("roll").press(4, 3)
    expect(feld().map((n) => n[4])).toEqual([{ r: 3 }, { r: 3 }])
  })
  it("Doppelklick setzt nur diese Säule auf den Standard, der Zusatz verschwindet ganz", () => {
    const a = strich("chance")
    a.press(1, 0.2); a.press(1, 0.2); a.reset(1)
    expect(p().notes[1]).toEqual([120, 120, HAT, 100])
    const b = strich("velocity")
    b.press(0, 5); b.reset(0)
    expect(werte("velocity")[0]).toBe(100)
  })
})
