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

describe("Verschiebung und Swing", () => {
  const anfaenge = (pattern: Pattern, part: Partial<Part> = {}) => klingt(pattern, part).map(([t]) => t)

  it("verschiebt in beide Richtungen, die Länge bleibt", () => {
    expect(klingt(muster([[480, 60, 36, 90, { s: 15 }], [960, 60, 36, 90, { s: -20 }]]))).toEqual([[495, 555, 36], [940, 1000, 36]])
    expect(klingt(muster([[480, 60, 36, 90, { s: 15 }]], { grid: { steps: 16, swing: 1 } }), {}, true)).toEqual([[480, 540, 36]])
  })
  it("bleibt im Block, auch weit daneben und bei angeschnittenen Blöcken", () => {
    const pattern = muster([[0, 60, 36, 90, { s: -30 }], [1800, 60, 38, 90, { s: 5000 }]])
    expect(klingt(pattern, { tick_start: BAR, length: 2 * BAR })).toEqual([
      [BAR, BAR + 60, 36], [3 * BAR - 1, 3 * BAR, 38], [2 * BAR - 30, 2 * BAR + 30, 36], [3 * BAR - 1, 3 * BAR, 38]])
    expect(klingt(muster([[480, 60, 36, 90, { s: -100 }]]), { tick_start: 1000, length: 200, offset: 450 })).toEqual([[1000, 1060, 36]])
    for (const [a, b] of klingt(muster(reihe({ s: 90 }), { grid: { steps: 16, swing: 1 } }), { tick_start: 7, length: 1000, offset: 333 })) {
      expect(a >= 7 && a < b && b <= 1007).toBe(true)
    }
  })
  it("jeder zweite Schritt kommt später, in jedem Durchlauf", () => {
    const pattern = muster(reihe(), { grid: { steps: 16, swing: 0.5 } })
    expect(anfaenge(pattern, { length: 2 * BAR })).toEqual(Array.from({ length: 32 }, (_, i) => i * STEP + (i % 2) * 30))
  })
  it("Triolen und ungerade Schrittzahl, der letzte Schritt bleibt gerade", () => {
    const drei = Array.from({ length: 12 }, (_, i): Note => [i * 160, 50, 42, 90])
    expect(anfaenge(muster(drei, { grid: { steps: 12, swing: 1 } }))).toEqual(drei.map(([t], i) => t + (i % 2) * 80))
    const sieben = Array.from({ length: 7 }, (_, i): Note => [Math.round((i * BAR) / 7), 50, 42, 90])
    anfaenge(muster(sieben, { grid: { steps: 7, swing: 1 } }))
      .forEach((t, i) => expect(Math.abs(t - (i + (i % 2) / 2) * (BAR / 7))).toBeLessThanOrEqual(1))
  })
  it("die Zeile hat ihren eigenen Swing, auch 0; dazwischen bleibt die Reihenfolge", () => {
    const grid = { steps: 16, swing: 1, rows: { 36: { swing: 0 }, 38: { swing: 0.5 }, 40: { mute: false } } }
    expect(anfaenge(muster([36, 38, 40, 42].map((pitch): Note => [STEP, 60, pitch, 90]), { grid }))).toEqual([120, 150, 180, 180])
    const a = anfaenge(muster(Array.from({ length: BAR }, (_, i): Note => [i, 1, 42, 90]), { grid }))
    expect(a.every((t, i) => i === 0 || t >= a[i - 1])).toBe(true)
    expect(a[a.length - 1]).toBeLessThan(BAR)
  })
  it("ohne Zusätze und mit Swing 0 ist alles wie geschrieben", () => {
    const pattern = muster(Array.from({ length: 300 }, (_, i): Note => [(i * 37) % BAR, 1 + i, i % 128, 1 + (i % 127)]))
    const part = { tick_start: 77, length: 5000, offset: 700 }
    expect(klingt(pattern, part)).toEqual(klingt(pattern, part, true))
    expect(klingt(muster([[1800, 500, 36, 90]]))).toEqual([[1800, BAR, 36]])
  })
})

describe("Wirbel", () => {
  it("teilt die Länge der Note in gleiche Schläge ohne Lücke", () => {
    expect(klingt(muster([[480, 120, 38, 90, { r: 4 }]]))).toEqual([[480, 510, 38], [510, 540, 38], [540, 570, 38], [570, 600, 38]])
    for (let duration = 1; duration <= 40; duration++) {
      for (let r = 1; r <= 8; r++) {
        const schlaege = klingt(muster([[0, duration, 38, 90, { r }]]))
        expect(schlaege).toHaveLength(Math.min(r, duration))
        expect([schlaege[0][0], schlaege[schlaege.length - 1][1]]).toEqual([0, duration])
        expect(schlaege.every(([a, b], i) => b > a && (i === 0 || a === schlaege[i - 1][1]))).toBe(true)
      }
    }
  })
  it("endet mit dem Block und fällt als Ganzes", () => {
    expect(klingt(muster([[1800, 240, 38, 90, { r: 4 }]]))).toEqual([[1800, 1860, 38], [1860, 1920, 38]])
    expect(klingt(muster([[0, 120, 38, 90, { r: 4 }]]), {}, true)).toEqual([[0, 120, 38]])
    const anzahl = klingt(muster([[0, 120, 38, 90, { r: 4, p: 0.5 }]]), { length: 100 * BAR }).length
    expect([anzahl % 4, anzahl > 0, anzahl < 400]).toEqual([0, true, true])
  })
  it("jeder Schlag zählt im Budget, bevor er entsteht", () => {
    const zaehlt = (pattern: Pattern, part: Partial<Part>, limit: number) => {
      try { return placeTrack({ p: pattern }, spur(part), new Budget(limit)).notes.length } catch (e) { return (e as { code?: string }).code }
    }
    const pattern = muster([[0, 120, 38, 90, { r: 8 }], [960, 3, 38, 90, { r: 8 }]])
    expect([zaehlt(pattern, { length: 2 * BAR }, 22), zaehlt(pattern, { length: 2 * BAR }, 21)]).toEqual([22, "too_many_events"])
    expect([zaehlt(pattern, { length: 960 }, 8), zaehlt(pattern, { length: 960 }, 7)]).toEqual([8, "too_many_events"])
    const start = performance.now()
    expect(zaehlt(pattern, { length: 900_000_000 }, 600_000)).toBe("too_many_events")
    expect(performance.now() - start).toBeLessThan(100)
  })
})

describe("Zeilen stumm und solo", () => {
  const drei = [36, 38, 42].map((pitch): Note => [0, 60, pitch, 90])
  const hoerbar = (rows: Pattern["grid"]["rows"], plain = false) =>
    klingt(muster(drei, { grid: { steps: 16, swing: 0, rows } }), {}, plain).map(([, , pitch]) => pitch)

  it("stumm schweigt, solo lässt nur Solo-Zeilen übrig, stumm und solo zusammen schweigt", () => {
    expect(hoerbar({})).toEqual([36, 38, 42])
    expect(hoerbar({ 38: { mute: true } })).toEqual([36, 42])
    expect(hoerbar({ 36: { solo: true }, 38: { mute: true } })).toEqual([36])
    expect(hoerbar({ 36: { solo: true }, 42: { solo: true } })).toEqual([36, 42])
    expect(hoerbar({ 36: { solo: true, mute: true }, 42: { solo: true } })).toEqual([42])
    expect(hoerbar({ 36: { solo: true } }, true)).toEqual([36, 38, 42])
  })
  it("gilt nur im eigenen Pattern, für die geschriebene Tonhöhe und nicht für Regler", () => {
    const still = muster(drei, { grid: { steps: 16, swing: 0, rows: { 36: { solo: true } } }, events: [[0, "cc", 7, 90]] })
    const track = spur()
    track.transpose = 2
    track.parts.push({ ...track.parts[0], id: "b2", pattern_id: "q", tick_start: BAR })
    const placed = placeTrack({ p: still, q: muster(drei) }, track, new Budget())
    expect(placed.notes.map((n) => [n.start, n.pitch])).toEqual([[0, 38], [BAR, 38], [BAR, 40], [BAR, 44]])
    expect(placed.events).toHaveLength(1)
  })
})
