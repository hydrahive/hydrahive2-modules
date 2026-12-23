import { describe, expect, it } from "vitest"
import { fill, stepOf, stepTick, variation } from "../edit/beat"
import { isSong } from "../studio/songCheck"
import type { Note, Pattern } from "../types"
import { type BeatId, BEATS, beatPattern, startBeats } from "./startBeats"

const IDS = startBeats.map((b) => b.id)
const KICKS = [35, 36]
const beat = (id: BeatId) => startBeats.find((b) => b.id === id)!

/** Kleinster Song um ein Pattern herum, so wie ihn der Notfall-Stand prüft */
const song = (pattern: Pattern) => ({
  format: "hydrahive.song", format_version: 2, id: "s1", version: 1, title: "Beat", ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [],
  patterns: { p1: pattern }, tracks: [], master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null },
  created_at: "", updated_at: "",
})
/** Schritte einer Zeile, ab 0 über alle Takte */
const steps = (p: Pattern, pitch: number) => p.notes.filter((n) => n[2] === pitch).map((n) => stepOf(p, n[0]))

describe("Liste der Start-Beats", () => {
  it("mindestens 14 Beats, jeder Stil nur einmal", () => {
    expect(IDS.length).toBeGreaterThanOrEqual(14)
    expect(new Set(IDS).size).toBe(IDS.length)
    expect(new Set(startBeats.map((b) => b.style)).size).toBe(IDS.length)
  })
  it("Tempo und Taktart taugen für den Song, 3/4 und 7/8 sind dabei", () => {
    for (const { bpm, num, den, bars } of startBeats) {
      expect(bpm).toBeGreaterThanOrEqual(60)
      expect(bpm).toBeLessThanOrEqual(200)
      expect([2, 4, 8]).toContain(den)
      expect(Number.isInteger(num) && num > 0 && bars > 0).toBe(true)
    }
    expect(startBeats.map((b) => `${b.num}/${b.den}`)).toEqual(expect.arrayContaining(["4/4", "3/4", "7/8"]))
  })
})

describe.each(IDS)("%s", (id) => {
  const p = beatPattern(id)

  it("geschrieben ist er sauber: gleich lange Takte, bekannte Zeichen, Zusätze nur auf Schlägen", () => {
    const { rows } = BEATS[id] as { rows: readonly (readonly [number, string, Record<number, unknown>?])[] }
    const bar = p.grid.steps / beat(id).bars
    expect(new Set(rows.map((r) => r[0])).size).toBe(rows.length)
    for (const [, hits, extras] of rows) {
      const bars = hits.split("|").map((b) => b.replace(/\s/g, ""))
      expect(bars.map((b) => b.length)).toEqual(Array(beat(id).bars).fill(bar))
      expect(bars.join("")).toMatch(/^[.gsxXA]+$/)
      for (const step of Object.keys(extras ?? {})) expect(bars.join("")[Number(step)], step).toMatch(/[gsxXA]/)
    }
  })
  it("das Format nimmt ihn an, Länge und Raster passen zur Taktart", () => {
    const { num, den, bars } = beat(id)
    expect(isSong(song(p))).toBe(true)
    expect(isSong(song({ ...p, notes: [[0, 1, 128, 1]] }))).toBe(false)
    expect(p.kind).toBe("drums")
    expect(p.length).toBe((bars * num * 1920) / den)
    expect(p.grid.steps).toBeGreaterThanOrEqual(8)
    expect(p.grid.steps).toBeLessThanOrEqual(64)
  })
  it("alle Noten liegen auf dem Raster, im Pattern und in der GM-Belegung", () => {
    for (const [tick, duration, pitch] of p.notes) {
      expect(tick).toBe(stepTick(p, stepOf(p, tick)))
      expect(tick + duration).toBeLessThanOrEqual(p.length)
      expect(pitch).toBeGreaterThanOrEqual(35)
      expect(pitch).toBeLessThanOrEqual(81)
    }
    expect(new Set(p.notes.map((n) => `${n[0]}/${n[2]}`)).size).toBe(p.notes.length)
    expect(p.notes.map((n) => n[0])).toEqual(p.notes.map((n) => n[0]).sort((a, b) => a - b))
  })
  it("Bassdrum ist da, offene und geschlossene Hi-Hat nie zugleich", () => {
    expect(p.notes.some((n) => KICKS.includes(n[2]))).toBe(true)
    const open = new Set(steps(p, 46))
    expect(steps(p, 42).filter((s) => open.has(s))).toEqual([])
  })
  it("jeder Aufruf liefert dasselbe in eigenen Objekten", () => {
    const again = beatPattern(id, "Meiner")
    expect(again).toEqual({ ...p, name: "Meiner" })
    expect(again.notes).not.toBe(p.notes)
    expect(again.grid).not.toBe(p.grid)
    expect(again.events).not.toBe(p.events)
    again.notes.forEach((note, i) => {
      expect(note).not.toBe(p.notes[i])
      if (note[4]) expect(note[4]).not.toBe(p.notes[i][4])
    })
  })
  it("Variante und Füller funktionieren darauf", () => {
    const before = structuredClone(p)
    for (let seed = 1; seed <= 20; seed++) {
      for (const edit of [variation(p, seed, 0.6), fill(p, seed)]) {
        expect(edit.notes).not.toEqual(p.notes)
        expect(edit.chosen.size).toBeGreaterThan(0)
        expect(isSong(song({ ...p, notes: edit.notes as Note[] }))).toBe(true)
        expect(edit.notes.every((n) => n[0] >= 0 && n[0] < p.length)).toBe(true)
        expect(edit.notes.some((n) => KICKS.includes(n[2]))).toBe(true)
      }
    }
    expect(p).toEqual(before)
  })
})

it("keine zwei Beats sind gleich, auch nicht beim Ablauf der Bassdrum und Snare allein", () => {
  const all = IDS.map((id) => beatPattern(id))
  expect(new Set(all.map((p) => JSON.stringify(p.notes))).size).toBe(IDS.length)
  const core = all.map((p) => JSON.stringify([p.length, ...p.notes.filter((n) => [35, 36, 37, 38, 39].includes(n[2])).map((n) => [n[0], n[2]])]))
  expect(new Set(core).size).toBe(IDS.length)
})

describe("Woran man den Stil erkennt", () => {
  it("House und Techno: Bassdrum auf jedem Viertel, nur House hat Klatschen auf 2 und 4", () => {
    expect(steps(beatPattern("house"), 36)).toEqual([0, 4, 8, 12])
    expect(steps(beatPattern("house"), 39)).toEqual([4, 12])
    expect(steps(beatPattern("techno"), 36)).toEqual([0, 4, 8, 12, 16, 20, 24, 28])
    expect([38, 39, 40].flatMap((x) => steps(beatPattern("techno"), x))).toEqual([])
  })
  it("Trap: Snare nur auf der 3, Wirbel in der Hi-Hat", () => {
    const p = beatPattern("trap")
    expect(steps(p, 38)).toEqual([8, 24])
    expect(p.notes.filter((n) => n[2] === 42 && (n[4]?.r ?? 1) > 1).length).toBeGreaterThanOrEqual(3)
  })
  it("One Drop: Bassdrum und Randschlag auf der 3, die Eins bleibt ohne Bassdrum", () => {
    const p = beatPattern("reggae")
    expect(steps(p, 36)).toEqual([4, 12])
    expect(steps(p, 37)).toEqual(expect.arrayContaining([4, 12]))
  })
  it("Bossa Nova: Clave über zwei Takte", () => {
    expect(steps(beatPattern("bossa"), 37)).toEqual([0, 3, 6, 10, 13])
  })
  it("Swing und Shuffle sind triolisch", () => {
    expect(beatPattern("swing").grid).toEqual({ steps: 24, swing: 0 })
    expect(steps(beatPattern("swing"), 51).slice(0, 6)).toEqual([0, 3, 5, 6, 9, 11])
    expect(beatPattern("shuffle").grid).toEqual({ steps: 16, swing: 2 / 3 })
  })
  it("Funk: Geisternoten auf der Snare", () => {
    expect(beatPattern("funk").notes.filter((n) => n[2] === 38 && n[3] <= 50).length).toBeGreaterThanOrEqual(4)
  })
  it("Walzer: Bassdrum nur auf der Eins", () => {
    expect(steps(beatPattern("waltz"), 36)).toEqual([0, 6])
  })
})
