// Zusätze der Noten beim Ausschreiben: Wahrscheinlichkeit, Verschiebung, Swing, Wirbel, stumme Zeilen (E2, E7).
import { describe, expect, it } from "vitest"
import type { MidiTrack, Note, NoteExtra, Part, Pattern } from "../types"
import { Budget, placeTrack } from "./place"

const BAR = 1920
const STEP = 120
const muster = (notes: Note[], o: Partial<Pattern> = {}): Pattern =>
  ({ name: "Beat", kind: "drums", length: BAR, grid: { steps: 16, swing: 0 }, notes, events: [], ...o })
const spur = (part: Partial<Part> = {}): MidiTrack => ({
  id: "t", name: "Beat", kind: "midi", role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false,
  inserts: [], sends: {}, automation: [], transpose: 0, velocity_offset: 0, delay_ms: 0,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" },
  parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false, ...part }],
})
/** [Anfang, Ende, Tonhöhe] */
const klingt = (pattern: Pattern, part: Partial<Part> = {}, plain = false) =>
  placeTrack({ p: pattern }, spur(part), new Budget(), plain).notes.map((n) => [n.start, n.end, n.pitch])
const reihe = (extra?: NoteExtra, pitch = 42): Note[] =>
  Array.from({ length: 16 }, (_, i): Note => (extra ? [i * STEP, 60, pitch, 90, extra] : [i * STEP, 60, pitch, 90]))

describe("Wahrscheinlichkeit", () => {
  it("0 klingt nie, 1 und ohne Angabe immer, ohne Zusätze gelesen jede", () => {
    expect(klingt(muster(reihe({ p: 0 })), { length: 50 * BAR })).toEqual([])
    expect(klingt(muster(reihe({ p: 1 })), { length: 50 * BAR })).toHaveLength(800)
    expect(klingt(muster(reihe({ p: 1 })))).toEqual(klingt(muster(reihe())))
    expect(klingt(muster(reihe({ p: 0 })), {}, true)).toEqual(klingt(muster(reihe())))
  })
  it("trifft über viele Durchläufe ungefähr den Anteil", () => {
    for (const p of [0.1, 0.5, 0.9]) {
      expect(Math.abs(klingt(muster(reihe({ p })), { length: 500 * BAR }).length / 8000 - p)).toBeLessThan(0.02)
    }
  })
  it("fällt immer gleich, aber je Durchlauf und Block anders", () => {
    const pattern = muster(reihe({ p: 0.5 }))
    const alle = klingt(pattern, { length: 8 * BAR })
    expect(klingt(structuredClone(pattern), { length: 8 * BAR })).toEqual(alle)
    const runden = Array.from({ length: 8 }, (_, i) =>
      `${alle.filter(([t]) => t >= i * BAR && t < (i + 1) * BAR).map(([t]) => t - i * BAR)}`)
    expect(new Set(runden).size).toBe(8)
    expect(klingt(pattern, { length: 8 * BAR, id: "b2" })).not.toEqual(alle)
    // Verschieben und verlängern würfelt nicht neu
    expect(klingt(pattern, { length: 9 * BAR, tick_start: BAR }).slice(0, alle.length)).toEqual(alle.map(([a, b, c]) => [a + BAR, b + BAR, c]))
  })
  it("hängt nicht an den anderen Noten", () => {
    const eins = reihe({ p: 0.5 })
    const allein = klingt(muster(eins), { length: 4 * BAR })
    const dazu = klingt(muster([...reihe({ p: 0.5 }, 38), ...[...eins].reverse(), [7, 60, 42, 90, { p: 0.5 }]]), { length: 4 * BAR })
    expect(dazu.filter(([t, , pitch]) => pitch === 42 && t % STEP === 0).sort((a, b) => a[0] - b[0])).toEqual(allein)
    // Zwei Tonhöhen auf denselben Schritten fallen unabhängig
    expect(dazu.filter(([, , pitch]) => pitch === 38).map(([t]) => t)).not.toEqual(allein.map(([t]) => t))
  })
})
