import { describe, expect, it } from "vitest"
import type { Note, Song } from "../types"
import { headNear } from "./heads"
import { seededRandom } from "../core/random"
import { shownNotes, songToScore } from "./songScore"
import { SMOOTH_GRIDS, type SmoothGrid } from "./smooth"

const muster = (notes: Note[], length = 1920) => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] })
const block = (id: string, tick_start: number, length = 1920, offset = 0) => ({ id, pattern_id: "p", tick_start, length, offset, mute: false })
const lied = (notes: Note[], parts = [block("b", 0)], more: object = {}, drums = false) => ({
  id: "s", title: "", key: null, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: { p: muster(notes) },
  tracks: [{ id: "t", kind: "midi", name: "", mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", drums }, parts, clips: [], ...more }],
}) as unknown as Song
const koepfe = (song: Song, grid: SmoothGrid | null = null) => { const s = songToScore(song, { trackId: null, grid })!; return [...s.heads(0, s.bars.length)] }

describe("Herkunft der Notenköpfe", () => {
  it("jeder Kopf führt zum Noten-Objekt und zum Block, mit allen Rastern, transponiert", () => {
    const notes: Note[] = [[7, 470, 60, 90], [475, 300, 64, 90], [955, 900, 67, 90]], song = lied(notes, [block("b", 0)], { transpose: 5 })
    for (const grid of [null, ...Object.keys(SMOOTH_GRIDS)] as (SmoothGrid | null)[]) {
      const found = koepfe(song, grid)
      expect(new Set(found.flatMap(([, h]) => h.sources.map((s) => s.note)))).toEqual(new Set(notes))
      for (const [, h] of found) for (const { note, part } of h.sources) { expect(notes.includes(note)).toBe(true); expect([h.pitch, part.id, h.trackId]).toEqual([note[2] + 5, "b", "t"]) }
    }
  })
  it("angebundene Teile gehören zur selben Note, auch über den Taktstrich", () => {
    const note: Note = [1440, 1200, 60, 90], song = lied([note], [block("b", 0, 3840)])
    song.patterns.p.length = 3840
    const found = koepfe(song); expect(found.map(([, h]) => [h.bar, h.at, h.tieIn, h.tieOut])).toEqual([[0, 1440, false, true], [1, 0, true, false]])
    expect(found.every(([, h]) => h.sources.length === 1 && h.sources[0].note === note)).toBe(true)
  })
  it("Wiederholung und Geister-Kopie: dieselbe Note, der jeweilige Block", () => {
    const note: Note = [0, 480, 60, 90], found = koepfe(lied([note], [block("a", 0, 3840), block("z", 3840)]))
    expect(found.map(([, h]) => [h.bar, h.sources[0].part.id, h.sources[0].note === note])).toEqual([[0, "a", true], [1, "a", true], [2, "z", true]])
  })
  it("fallen gleiche Töne zusammen, steht der Kopf für beide", () => {
    const notes: Note[] = [[0, 480, 60, 90], [20, 200, 60, 90]], [[, kopf]] = koepfe(lied(notes), "1/8")
    expect(kopf.sources.map((s) => s.note)).toEqual(notes)
  })
  it("Schlagzeug: zwei Bassdrums sind ein Kopf für beide, die Kennung folgt dem Platz auf den Linien", () => {
    const notes: Note[] = [[0, 10, 35, 90], [0, 10, 36, 90], [0, 10, 42, 90]], found = koepfe(lied(notes, undefined, {}, true))
    expect(found.map(([id, h]) => [id, h.sources.length])).toEqual([["0/0/1/0/79/0", 1], ["0/0/2/0/65/0", 2]])
  })
  it("Kennungen zählen je Blatt ab dessen erstem Takt und sind eindeutig", () => {
    const s = songToScore(lied([[0, 480, 40, 90], [0, 480, 72, 90], [480, 480, 76, 90]], [block("a", 0, 7680)]), { trackId: null, grid: null })!
    expect([...s.heads(2, 4).keys()]).toEqual([...s.heads(0, 2).keys()]); expect(new Set([...s.heads(2, 4).values()].map((h) => h.bar))).toEqual(new Set([2, 3]))
    expect(s.heads(0, 4).size).toBe(12)
  })
})

it("Treffer: der nächste Kopf im Umkreis, sonst keiner", () => {
  const akkord = [{ id: "a", x: 100, y: 50 }, { id: "b", x: 100, y: 54 }, { id: "c", x: 130, y: 50 }]
  expect([[101, 51], [99, 53], [124, 50], [115, 50], [100, 70]].map(([x, y]) => headNear(akkord, x, y, 9, 7)?.id ?? null)).toEqual(["a", "b", "c", null, null])
})

describe("Was auf dem Blatt steht", () => {
  it("ausgewürfelte, abgeschnittene, stumme und fremde Noten zählen nicht", () => {
    const da: Note = [0, 240, 60, 90], nie: Note = [480, 240, 62, 90, { p: 0 }], hinten: Note = [1440, 240, 64, 90], alle = new Set([da, nie, hinten])
    const song = lied([da, nie, hinten], [block("b", 0, 960)]), score = songToScore(song, { trackId: null, grid: "1/8" })!
    expect([...shownNotes(song, score, "p", alle)]).toEqual([da]); expect(shownNotes(song, score, "p", new Set([nie, hinten])).size).toBe(0)
    expect([shownNotes(song, { ...score, trackIds: ["x"] }, "p", alle).size, shownNotes(song, score, "weg", alle).size]).toEqual([0, 0])
    const stumm = lied([da], [{ ...block("b", 0), mute: true }]); expect(shownNotes(stumm, score, "p", alle).size).toBe(0)
  })
  it("Zufall: genau die Noten, zu denen es einen Kopf gibt", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const r = seededRandom(seed), notes = Array.from({ length: 40 }, (): Note => [Math.floor(r() * 2400), 1 + Math.floor(r() * 900), 30 + Math.floor(r() * 60), 90, ...(r() < 0.3 ? [{ p: 0.5 }] : [])] as unknown as Note)
      const song = lied(notes, [block("a", 0, 1700, seed % 3 ? 0 : 500), block("z", 3000, 900)], { transpose: seed % 4 === 0 ? 40 : 0 }, seed % 5 === 0), grid = [null, ...Object.keys(SMOOTH_GRIDS)][seed % 7] as SmoothGrid | null
      const score = songToScore(song, { trackId: null, grid })!, koepfe_ = new Set([...score.heads(0, score.bars.length).values()].flatMap((h) => h.sources.map((x) => x.note)))
      expect(shownNotes(song, score, "p", new Set(notes))).toEqual(koepfe_)
    }
  })
})
