import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { MidiEvent, Note, Pattern } from "../types"
import { isNoteEvent, kindOf, type SongEvent } from "./eventFields"
import { orderedEvents } from "./eventList"
import { findHits, type RulePlace } from "./logicalMatch"
import { LOGICAL_PRESETS, type PresetId } from "./logicalPresets"
import { isRule, isRuleBody, type Action, type Condition, type Group, type Match } from "./logicalRule"
import { runRule } from "./logicalRun"

const TAKTE = [{ start: 0, beat: 480, length: 1920 }], ORT: RulePlace = { bars: TAKTE, only: null }
const muster = (notes: Note[], events: MidiEvent[] = [], length = 1920): Pattern => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
const wenn = (conditions: Condition[], match: Match = "all") => ({ match: "all" as const, groups: [{ match, conditions }] })
const regel = (conditions: Condition[], ...actions: Action[]) => ({ ...wenn(conditions), actions })
const NOTE: Condition = { test: "kind", kind: "note" }

describe("Bedingungen", () => {
  // Akkord C4 E4 G4 auf 0, D4 auf 500 (20 Ticks neben Schlag 2), C5 auf 960 mit 50 %
  const n: Note[] = [[0, 100, 60, 20], [0, 100, 64, 60], [5, 100, 67, 90], [500, 30, 62, 40], [960, 480, 72, 127, { p: 0.5, r: 2, s: -3 }]]
  const e: MidiEvent[] = [[0, "cc", 7, 60], [600, "cc", 7, 70], [700, "bend", 8000], [1000, "program", 3], [1900, "pressure", 9]]
  const p = muster(n, e), namen = new Map<SongEvent, string>([...n.map((x, i): [SongEvent, string] => [x, `n${i}`]), ...e.map((x, i): [SongEvent, string] => [x, `e${i}`])])
  const treffer = (c: Condition[], match: Match = "all", ort = ORT) => findHits(p, wenn(c, match), ort).map((x) => namen.get(x)).join(" ")
  it.each<[string, Condition, string]>([
    ["Art", { test: "kind", kind: "bend" }, "e2"], ["Tonhöhe", { test: "range", field: "pitch", min: 62, max: 64 }, "n1 n3"],
    ["Regler", { test: "range", field: "controller", min: 7, max: 7 }, "e0 e1"], ["Wert", { test: "range", field: "value", min: null, max: 20 }, "n0 e2 e3 e4"],
    ["Länge", { test: "range", field: "length", min: 101, max: null }, "n4"], ["Wahrscheinlichkeit", { test: "range", field: "p", min: null, max: 0.5 }, "n4"],
    ["Wirbel", { test: "range", field: "r", min: 2, max: 2 }, "n4"], ["Verschiebung", { test: "range", field: "s", min: null, max: -1 }, "n4"],
    ["Tonname", { test: "tone", tone: 0 }, "n0 n4"], ["Schlag", { test: "beat", beat: 2, tolerance: null }, "n3 e1 e2"], ["Schlag genau", { test: "beat", beat: 2, tolerance: 19 }, ""],
    ["Schlag mit Toleranz, auch kurz davor", { test: "beat", beat: 1, tolerance: 20 }, "e0 n0 n1 n2 e4"], ["Raster", { test: "grid", step: 480, tolerance: 5 }, "e0 n0 n1 n2 n4"],
    ["Block", { test: "block", min: 50, max: 99 }, "n4 e3 e4"], ["Akkord", { test: "chord", role: "any" }, "n0 n1 n2"], ["oben", { test: "chord", role: "top" }, "n2"], ["unten", { test: "chord", role: "bottom" }, "n0"],
    ["erstes", { test: "edge", edge: "first" }, "e0 n0 e2 e3 e4"], ["letztes", { test: "edge", edge: "last" }, "e1 e2 n4 e3 e4"], ["jedes zweite je Reihe", { test: "every", n: 2, offset: 2 }, "n1 n3 e1"],
  ])("%s", (_name, c, soll) => {
    expect(treffer([c])).toBe(soll)
    const alle = orderedEvents(p).map((x) => namen.get(x)!)
    expect(treffer([{ ...c, negate: true }])).toBe(alle.filter((x) => !soll.split(" ").includes(x)).join(" "))
  })
  it("UND, ODER, zwei Ebenen, leer, nur Auswahl; jedes n-te zählt unter den übrigen", () => {
    const laut: Condition = { test: "range", field: "value", min: 60, max: null }, tief: Condition = { test: "range", field: "pitch", min: null, max: 62 }
    expect([treffer([laut, NOTE]), treffer([laut, tief]), treffer([tief, { test: "kind", kind: "bend" }], "any")]).toEqual(["n1 n2 n4", "", "n0 n3 e2"])
    const g: Group[] = [{ match: "any", conditions: [tief, laut] }, { match: "all", conditions: [NOTE, { test: "beat", beat: 1, tolerance: null }] }]
    expect((["all", "any"] as const).map((match) => findHits(p, { match, groups: g }, ORT).map((x) => namen.get(x)).join(" "))).toEqual(["n0 n1 n2", "e0 n0 n1 n2 n3 e1 n4"])
    expect([treffer([]).split(" ").length, treffer([NOTE], "all", { bars: TAKTE, only: new Set([n[3], e[0]]) }), treffer([laut, NOTE, { test: "every", n: 2, offset: 2 }])]).toEqual([10, "n3", "n2"])
  })
  it("Taktwechsel und ein Pattern, das mitten im Takt beginnt", () => {
    const q = muster([[0, 1, 60, 1], [480, 1, 60, 1], [960, 1, 60, 1], [1440, 1, 60, 1]]), eins: Condition = { test: "beat", beat: 1, tolerance: 0 }
    expect(findHits(q, wenn([eins]), { bars: [{ start: -480, beat: 480, length: 960 }, { start: 960, beat: 240, length: 1440 }], only: null }).map((x) => x[0])).toEqual([480, 960])
  })
})

describe("Handlungen", () => {
  const p = muster([[0, 100, 60, 50], [500, 100, 62, 100], [1000, 100, 64, 120]], [[0, "cc", 7, 60]])
  const noten = (...a: Action[]) => runRule(p, regel([NOTE], ...a), ORT).pattern.notes
  it("löschen und nur auswählen", () => {
    const weg = runRule(p, regel([{ test: "range", field: "pitch", min: 62, max: null }], { do: "delete" }), ORT); expect([weg.pattern.notes, weg.selected, weg.hits.length]).toEqual([[p.notes[0]], [], 2]); expect(weg.pattern.events).toBe(p.events)
    const nur = runRule(p, regel([NOTE], { do: "select" }), ORT); expect(nur.pattern).toBe(p); expect(nur.selected).toEqual(p.notes); expect(nur.changed.size).toBe(0)
  })
  it("setzen, addieren, multiplizieren, in den Grenzen, nur was das Feld hat", () => {
    expect([noten({ do: "set", field: "value", value: 500 }), noten({ do: "add", field: "value", value: 10 }), noten({ do: "multiply", field: "value", value: 0.5 })].map((l) => l.map((n) => n[3]))).toEqual([[127, 127, 127], [60, 110, 127], [25, 50, 60]])
    expect(runRule(p, regel([], { do: "set", field: "controller", value: 11 }), ORT).pattern).toEqual({ ...p, events: [[0, "cc", 11, 60]] })
    expect(noten({ do: "add", field: "tick", value: 5000 }).map((n) => n[0])).toEqual([1919, 1919, 1919]); expect(noten({ do: "set", field: "p", value: 0.5 })[0]).toEqual([0, 100, 60, 50, { p: 0.5 }])
  })
  it("Zufall: fester Startwert, in Grenzen, dazu oder statt dessen", () => {
    const z = (seed: number, relative = false): Action => ({ do: "random", field: "value", min: 30, max: 40, relative, seed })
    expect(noten(z(7))).toEqual(noten(z(7))); expect(noten(z(7))).not.toEqual(noten(z(8)))
    for (const n of noten(z(7))) { expect(n[3]).toBeGreaterThanOrEqual(30); expect(n[3]).toBeLessThanOrEqual(40) }
    expect(noten(z(7, true)).map((n, i) => n[3] - p.notes[i][3])[0]).toBeGreaterThanOrEqual(30)
  })
  it("Verlauf, Raster, bis zur nächsten, nacheinander", () => {
    expect(noten({ do: "ramp", field: "value", start: 20, end: 100 }).map((n) => n[3])).toEqual([20, 60, 100])
    const spaet = muster([[1900, 5, 60, 1], [130, 5, 60, 1], [710, 5, 61, 1]]); expect(runRule(spaet, regel([], { do: "quantize", step: 480 }), ORT).pattern.notes.map((n) => n[0])).toEqual([1440, 0, 480])
    expect(noten({ do: "legato" }).map((n) => n[1])).toEqual([500, 500, 100]); expect(noten({ do: "set", field: "value", value: 10 }, { do: "multiply", field: "value", value: 3 }).map((n) => n[3])).toEqual([30, 30, 30])
  })
  it("verdoppeln: Folgendes gilt den Kopien, außerhalb entsteht nichts", () => {
    const r = runRule(p, regel([NOTE], { do: "copy", ticks: 950, pitch: 12 }, { do: "set", field: "value", value: 9 }), ORT)
    expect(r.pattern.notes).toEqual([...p.notes, [950, 100, 72, 9], [1450, 100, 74, 9]]); expect(r.pattern.notes[0]).toBe(p.notes[0]); expect([r.added.length, r.selected.length]).toEqual([2, 5])
  })
  it("zwei gleiche Noten aufeinander entstehen nicht, vorhandene bleiben", () => {
    const r = runRule(p, regel([NOTE], { do: "set", field: "pitch", value: 60 }, { do: "set", field: "tick", value: 0 }), ORT); expect([r.pattern.notes, r.merged]).toEqual([[p.notes[0]], 2])
    expect(runRule(p, regel([NOTE], { do: "copy", ticks: 0, pitch: 0 }), ORT).pattern).toBe(p)
    const tausch = muster([[0, 9, 60, 1], [480, 9, 60, 2]]); expect(runRule(tausch, regel([], { do: "add", field: "tick", value: 480 }), ORT).pattern.notes.map((n) => n[0])).toEqual([480, 960])
  })
})

describe("mitgelieferte Regeln", () => {
  const los = (id: PresetId, p: Pattern) => runRule(p, LOGICAL_PRESETS[id], ORT)
  const n = (tick: number, pitch: number, v = 80, l = 100): Note => [tick, l, pitch, v]
  it.each<[PresetId, Pattern, unknown]>([
    ["ghosts", muster([n(0, 60, 25), n(1, 60, 26)]), [n(1, 60, 26)]],
    ["quiet_hats", muster([n(0, 42, 39), n(1, 42, 40), n(2, 38, 10), n(3, 46, 1)]), [n(1, 42, 40), n(2, 38, 10)]],
    ["accent", muster([n(0, 60), n(480, 60), n(950, 60), n(1440, 60)]), [n(0, 60, 100), n(480, 60), n(950, 60, 100), n(1440, 60)]],
    ["short", muster([n(0, 60, 80, 29), n(1, 60, 80, 30)]), [n(1, 60, 80, 30)]],
    ["legato", muster([n(0, 60), n(0, 64), n(480, 62)]), [n(0, 60, 80, 480), n(0, 64, 80, 480), n(480, 62)]],
    ["octave", muster([n(0, 60), n(0, 120)]), [n(0, 60), n(0, 120), n(0, 72)]],
    ["crescendo", muster([n(0, 60), n(960, 60), n(1919, 60)]), [n(0, 60, 40), n(960, 60, 75), n(1919, 60, 110)]],
    ["half_hats", muster([n(0, 42), n(1, 43), n(2, 42), n(3, 46), n(4, 44)]), [n(0, 42), n(1, 43), [2, 100, 42, 80, { p: 0.5 }], n(3, 46), [4, 100, 44, 80, { p: 0.5 }]]],
    ["grid", muster([n(55, 60), n(130, 60)]), [n(0, 60), n(120, 60)]],
    ["echo", muster([n(0, 60, 100), n(1800, 60)]), [n(0, 60, 100), n(1800, 60), n(240, 60, 60)]],
  ])("%s", (id, p, soll) => expect(los(id, p).pattern.notes).toEqual(soll))
  it("eingespielte Akkorde bleiben beim Legato ein Akkord, wie in der Pianorolle", () => {
    const p = muster([n(0, 60), n(4, 64), n(9, 67), n(19, 72), n(480, 62)]); expect(los("legato", p).pattern.notes.map((x) => x[1])).toEqual([480, 476, 471, 461, p.notes[4][1]])
    expect(los("top", p).selected.map((x) => x[2])).toEqual([72, 62])
  })
  it("nur die Oberstimme, Regler ausdünnen, vermenschlichen", () => {
    const akkord = muster([n(0, 60), n(0, 67), n(0, 64), n(480, 50)]); expect(los("top", akkord).selected.map((x) => x[2])).toEqual([67, 50]); expect(los("top", akkord).pattern).toBe(akkord)
    const cc = (t: number, nr: number, v: number): MidiEvent => [t, "cc", nr, v]
    expect(los("thin", muster([], [cc(0, 7, 1), cc(1, 7, 2), cc(2, 7, 3), cc(3, 7, 4), cc(0, 64, 127), cc(1, 64, 0), cc(5, 11, 1), cc(6, 11, 2)])).pattern.events).toEqual([cc(0, 7, 1), cc(2, 7, 3), cc(3, 7, 4), cc(0, 64, 127), cc(1, 64, 0), cc(5, 11, 1), cc(6, 11, 2)])
    const viele = muster(Array.from({ length: 50 }, (_, i) => n(100 + i * 30, 60))), h = los("humanize", viele).pattern.notes; expect(h).toEqual(los("humanize", viele).pattern.notes)
    expect(new Set(h.map((x) => x[3])).size).toBeGreaterThan(5); h.forEach((x, i) => { expect(Math.abs(x[3] - 80)).toBeLessThanOrEqual(8); expect(Math.abs(x[0] - viele.notes[i][0])).toBeLessThanOrEqual(5) })
  })
  it("alle sind gültige Regeln", () => { for (const [name, r] of Object.entries(LOGICAL_PRESETS)) expect([name, isRuleBody({ name, ...r })]).toEqual([name, true]) })
})

describe("Prüfung und Zufall", () => {
  it("gemeinsame Beispiele mit dem Server", () => {
    const { valid, invalid } = JSON.parse(readFileSync(join(__dirname, "../../tests/logical_rules.json"), "utf8")) as Record<string, object[]>
    expect(valid.map((r) => isRule({ id: "a".repeat(32), name: "x", ...r }))).toEqual(valid.map(() => true)); expect(invalid.filter((r) => isRule({ id: "a".repeat(32), name: "x", ...r }))).toEqual([])
    expect([isRuleBody({ name: " ", ...valid[0] }), isRuleBody({ name: "x".repeat(81), ...valid[0] }), isRule({ id: "../x", name: "x", ...valid[0] }), isRuleBody(null)]).toEqual([false, false, false, false])
  })
  it("zufällige Patterns: dasselbe wie eine schlichte Rechnung, gültig, ohne neue Doppelte", () => {
    for (let seed = 1; seed <= 150; seed++) {
      const r = seededRandom(seed), k = (bis: number) => Math.floor(r() * bis), orte = new Set<number>()
      const notes = Array.from({ length: 60 }, (): Note => [k(1920), 1 + k(300), 30 + k(40), 1 + k(127)]).filter((x) => { const ort = x[0] * 128 + x[2], neu = !orte.has(ort); orte.add(ort); return neu })
      const p = muster(notes, Array.from({ length: 30 }, (): MidiEvent => [k(1920), "cc", k(3), k(128)])), min = 30 + k(30), max = min + k(20), grenze = k(127), schritt = 60 * (1 + k(4)), oder = r() < 0.5, dazu = k(80) - 40
      const c: Condition[] = [{ test: "range", field: "pitch", min, max, negate: true }, { test: "grid", step: schritt, tolerance: 10 }, { test: "range", field: "value", min: grenze, max: null }]
      const passt = (x: SongEvent) => { const t = [!(isNoteEvent(x) && x[2] >= min && x[2] <= max), Math.min(x[0] % schritt, schritt - (x[0] % schritt)) <= 10, x[3]! as number >= grenze]; return oder ? t.some(Boolean) : t.every(Boolean) }
      const aus = runRule(p, { ...wenn(c, oder ? "any" : "all"), actions: [{ do: "add", field: "value", value: dazu }] }, ORT), klemme = (v: number, u: number) => Math.min(127, Math.max(u, v))
      expect(aus.pattern.notes).toEqual(notes.map((x) => (passt(x) ? [x[0], x[1], x[2], klemme(x[3] + dazu, 1)] : x))); expect(aus.pattern.events).toEqual(p.events.map((x) => (passt(x) ? [x[0], "cc", x[2], klemme(x[3]! + dazu, 0)] : x)))
      p.notes.forEach((x, i) => { if (!passt(x)) expect(aus.pattern.notes[i]).toBe(x) })
      const wild = runRule(p, regel([c[1]], { do: "random", field: "tick", min: -99999, max: 99999, relative: true, seed }, { do: "quantize", step: schritt }, { do: "set", field: "pitch", value: 200 }, { do: "copy", ticks: k(500), pitch: -k(20) }, { do: "multiply", field: "length", value: 1e9 }), ORT).pattern
      expect(new Set(wild.notes.map((x) => x[0] * 128 + x[2])).size).toBe(wild.notes.length)
      for (const x of orderedEvents(wild)) { expect(x[0] >= 0 && x[0] < 1920 && x.every((v, i) => i === 1 && kindOf(x) !== "note" ? true : Number.isInteger(v))).toBe(true); if (isNoteEvent(x)) expect(x[1] >= 1 && x[0] + x[1] <= 1e9 && x[2] <= 127).toBe(true) }
    }
  })
  it("20.000 Ereignisse unter 100 ms", () => {
    const r = seededRandom(1), p = muster(Array.from({ length: 10000 }, (_, i): Note => [i * 30, 20, 40 + (i % 50), 1 + Math.floor(r() * 127)]), Array.from({ length: 10000 }, (_, i): MidiEvent => [i * 30 + 7, "cc", 1, i % 128]), 300_000)
    const zeiten = Object.values(LOGICAL_PRESETS).map((preset) => { const von = performance.now(); runRule({ ...p }, preset, ORT); return Math.round(performance.now() - von) })
    console.info("ms je Regel bei 20.000:", zeiten.join(" ")); expect(Math.max(...zeiten)).toBeLessThan(100)
  })
})
