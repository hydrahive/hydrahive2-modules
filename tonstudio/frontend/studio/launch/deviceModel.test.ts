import { describe, expect, it } from "vitest"
import type { MidiTrack } from "../../types"
import { clampFrom, keyOfPad, litLevels, litPan, litShares, LEVELS, movePitch, padOfKey, padPitches, PADS, padState, PANS, SHARES, START } from "./deviceModel"

const spur = (more: Partial<MidiTrack> = {}) => ({ kind: "midi", slots: { A: "a", B: "b" }, ...more }) as MidiTrack
const C_MOLL = { root: 0, kind: "minor" } as const
const zeile = (pads: (number | null)[], vonUnten: number) => pads.slice(56 - vonUnten * 8, 64 - vonUnten * 8)

describe("Session", () => {
  it("Zustand der Pads: leer, gefüllt, wartet, spielt, eingefroren", () => {
    expect(padState(spur(), "C", undefined)).toBe("empty")
    expect(padState(spur(), "A", undefined)).toBe("filled")
    expect(padState(spur(), "A", { now: "A", next: undefined })).toBe("plays")
    expect([padState(spur(), "A", { now: "A", next: "B" }), padState(spur(), "B", { now: "A", next: "B" })]).toEqual(["plays", "waits"])
    expect(padState(spur(), "A", { now: "stop", next: undefined })).toBe("filled")
    expect(padState(spur({ frozen: true }), "A", undefined)).toBe("frozen")
  })
  it("mehr als acht Spuren: Schieben hält am Rand", () => {
    expect([clampFrom(5, 20), clampFrom(99, 20), clampFrom(3, 4), clampFrom(-1, 20)]).toEqual([5, 12, 0, 0])
  })
})

describe("Mixer", () => {
  it("jede Stufe leuchtet bis zu ihrem Pad", () => {
    expect(LEVELS.map(litLevels)).toEqual([0, 2, 3, 4, 5, 6, 7, 8])
    expect([litLevels(-40), litLevels(-1), litLevels(24)]).toEqual([1, 6, 8])
  })
  it("Anteile für Hall und Echo: jede Stufe leuchtet bis zu ihrem Pad, auch ein winziger Anteil ist zu sehen", () => {
    expect(SHARES.map(litShares)).toEqual([0, 2, 3, 4, 5, 6, 7, 8])
    expect([litShares(0.01), litShares(0.08), litShares(0.6)]).toEqual([1, 2, 6])
  })
  it("Panorama leuchtet von der Mitte zur Seite", () => {
    const bild = (pan: number) => PANS.map((_, c) => (litPan(pan, c) ? "x" : ".")).join("")
    expect([0, -1, 1, 0.3, -0.6].map(bild)).toEqual(["...xx...", "xxxx....", "....xxxx", "....xx..", ".xxx...."])
  })
})

describe("Note", () => {
  it("chromatisch: Quarten, die sechste Spalte ist die erste der nächsten Zeile, eine Oktave liegt zwei hoch und zwei rechts", () => {
    const pads = padPitches("chromatic", 48, C_MOLL)
    expect(zeile(pads, 0)).toEqual([48, 49, 50, 51, 52, 53, 54, 55])
    expect(zeile(pads, 1)[0]).toBe(zeile(pads, 0)[5])
    expect(zeile(pads, 2)[2]).toBe(60)
  })
  it("Leiter: nur ihre Töne; Schlagzeug: vier Felder zu 4 × 4, das tiefste unten links", () => {
    expect(zeile(padPitches("scale", 48, C_MOLL), 0)).toEqual([48, 50, 51, 53, 55, 56, 58, 60])
    expect(zeile(padPitches("scale", 48, C_MOLL), 1)[0]).toBe(53)
    const drums = padPitches("drums", 36, C_MOLL)
    expect(zeile(drums, 0)).toEqual([36, 37, 38, 39, 68, 69, 70, 71])
    expect(new Set(drums).size).toBe(64)
  })
  it("Verschieben bleibt in 0 bis 127, über dem höchsten Ton ist das Pad leer", () => {
    expect(movePitch("scale", 48, "right", C_MOLL)).toBe(50)
    expect(movePitch("scale", 48, "left", C_MOLL)).toBe(46)
    expect(movePitch("drums", 36, "up", C_MOLL)).toBe(52)
    for (const layout of ["scale", "chromatic", "drums"] as const) for (const move of ["up", "down", "left", "right"] as const) {
      let first: number = START[layout]
      for (let i = 0; i < 200; i++) first = movePitch(layout, first, move, C_MOLL)
      const pads = padPitches(layout, first, C_MOLL)
      expect(pads.every((p) => p === null || (p >= 0 && p <= 127)), `${layout} ${move}`).toBe(true)
      expect(pads.filter((p) => p !== null).length, `${layout} ${move}`).toBeGreaterThan(20)
    }
  })
})

it("Tasten: Clips oben, mit Umschalt unten, Töne immer unten; jedes Pad kennt seine Taste", () => {
  expect([padOfKey("Digit1", false, false), padOfKey("Comma", false, false), padOfKey("Digit1", false, true)]).toEqual([0, 31, 32])
  expect([padOfKey("KeyZ", true, false), padOfKey("KeyZ", true, true), padOfKey("Digit9", true, false)]).toEqual([56, 56, null])
  for (const pad of PADS) expect(padOfKey(keyOfPad(pad), false, pad >= 32)).toBe(pad)
})
