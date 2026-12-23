// Aufnahme in den Song schreiben. Verglichen wird, was danach klingt (`flattenSong`).
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import type { Take, TakeRound } from "../core/takes"
import { isSong } from "../studio/songCheck"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Song } from "../types"
import { LIMITS, MAX_TICK, SLOTS } from "./limits"
import { recordTake, type RecordOptions } from "./record"

const T = 1920
const pat = (notes: Note[] = [], o: Partial<Pattern> = {}): Pattern => ({ name: "", kind: "notes", length: T, grid: { steps: 16, swing: 0 }, notes, events: [], ...o })
const block = (id: string, pattern_id: string, tick_start: number, length = T, offset = 0, mute = false): Part => ({ id, pattern_id, tick_start, length, offset, mute })
const lied = (parts: Part[] = [], patterns: Record<string, Pattern> = {}, spur: Partial<MidiTrack> = {}, more: Partial<Song> = {}): Song => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [], patterns,
  tracks: ["t", "x"].map((id) => ({ id, name: id, role: "other", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts: id === "t" ? parts : [], ...(id === "t" && spur) }) as MidiTrack),
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "", ...more })
type N = [start: number, end: number, pitch: number]
const runde = (from: number, to: number, notes: N[], events: MidiEvent[] = [], jump = false): TakeRound =>
  ({ from, to, jump, events, notes: notes.map(([start, end, pitch]) => ({ start, end, pitch, velocity: 90 })) })
const take = (...rounds: TakeRound[]): Take => ({ rounds })
const auf = (s: Song, t: Take, o: Partial<RecordOptions> = {}) => { const r = recordTake(s, "t", t, { mode: "overdub", ...o }); expect(isSong(r.song)).toBe(true); return r }
const spur = (s: Song) => s.tracks[0] as MidiTrack
const klang = (s: Song) => flattenSong(s)[0].events.flatMap((e) => (e.type === "on" ? [`${Math.round(e.time * 960)}:${e.pitch}`] : []))
const lage = (s: Song) => spur(s).parts.map((p) => [p.tick_start, p.length])
const code = (f: () => unknown) => { try { f(); return null } catch (e) { return (e as { code?: string }).code } }

describe("Überlagern", () => {
  it("neuer Block auf ganzen Takten, auch bei Taktwechsel; andere Teile bleiben dieselben Objekte", () => {
    const s = lied([], {}, {}, { signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: T, num: 3, den: 4 }] })
    const { song } = auf(s, take(runde(0, 3 * T, [[T + 100, T + 300, 60], [T + 1500, T + 1600, 62]])))
    expect([lage(song), klang(song)]).toEqual([[[T, 2880]], ["2020:60", "3420:62"]])
    expect([song.tracks[1] === s.tracks[1], s.patterns]).toEqual([true, {}])
  })
  it("in den vorhandenen Block, mit Versatz an der gehörten Stelle, das Pattern behält seinen Namen", () => {
    const s = lied([block("b", "p", T, 960, 480)], { p: pat([[480, 100, 40, 80]]) })
    const { song } = auf(s, take(runde(0, 3 * T, [[T + 240, T + 2000, 60]])))
    expect([klang(song), lage(song), Object.keys(song.patterns)]).toEqual([["1920:40", "2160:60"], [[T, 960]], ["p"]])
    expect(song.patterns.p.notes[0]).toBe(s.patterns.p.notes[0])
    expect(song.patterns.p.notes[1]).toEqual([720, 720, 60, 90])
  })
  it("wiederholtes Pattern: klingt nur in der gespielten Runde, die übrigen bleiben", () => {
    const { song } = auf(lied([block("b", "p", 0, 3 * 480)], { p: pat([[0, 100, 40, 80]], { length: 480, grid: { steps: 4, swing: 0 } }) }), take(runde(0, T, [[600, 700, 60]])))
    expect(klang(song)).toEqual(["0:40", "480:40", "600:60", "960:40"])
  })
  it("Geister-Kopie und Platz: Der bespielte Block bekommt eigene Noten", () => {
    const s = lied([block("b", "p", 0), block("c", "p", T)], { p: pat([[0, 100, 40, 80]]) })
    const { song } = auf(s, take(runde(0, T, [[480, 600, 60]])))
    expect([klang(song), song.patterns.p === s.patterns.p]).toEqual([["0:40", "480:60", "1920:40"], true])
    const platz = auf(lied([block("b", "p", 0)], { p: pat() }, { slots: { A: "p" } }), take(runde(0, T, [[480, 600, 60]]))).song
    expect([platz.patterns.p.notes, spur(platz).slots]).toEqual([[], { A: "p" }])
  })
  it("über einen Block hinaus: davor und dahinter eigene Blöcke, stumme Blöcke nehmen nichts auf", () => {
    const s = lied([block("b", "p", T), block("m", "p", 3 * T, T, 0, true)], { p: pat() })
    const { song } = auf(s, take(runde(0, 4 * T, [[100, 200, 60], [T + 100, T + 200, 61], [2 * T + 100, 2 * T + 200, 62], [3 * T, 3 * T + 9, 63]])))
    expect(klang(song)).toEqual(["100:60", "2020:61", "3940:62", "5760:63"])
    expect(song.patterns.p).toBe(s.patterns.p)
  })
  it("Loop: alle Runden zusammen in einem Block, derselbe Ton auf derselben Stelle zählt einmal", () => {
    const { song } = auf(lied(), take(runde(0, 2 * T, [[0, 100, 60]]), runde(0, 2 * T, [[0, 200, 60], [T, T + 100, 62]], [], true)))
    expect([lage(song), klang(song)]).toEqual([[[0, 2 * T]], ["0:60", "1920:62"]])
  })
  it("Swing des Blocks: Das Gespielte klingt, wo es gespielt wurde", () => {
    const s = lied([block("b", "p", 0)], { p: pat([], { grid: { steps: 16, swing: 2 / 3 } }) })
    const { song } = auf(s, take(runde(0, T, [[0, 50, 60], [160, 200, 61], [240, 300, 62], [333, 400, 63], [400, 450, 64]])))
    expect(klang(song)).toEqual(["0:60", "160:61", "240:62", "333:63", "400:64"])
  })
  it("Regler ersetzen denselben Regler, solange er bewegt wurde, danach gilt wieder der alte Wert", () => {
    const s = lied([block("b", "p", 0)], { p: pat([], { events: [[0, "cc", 7, 90], [0, "cc", 1, 10], [500, "cc", 1, 20]] }) })
    expect(auf(s, take(runde(0, T, [], [[480, "cc", 1, 50], [600, "cc", 1, 60]]))).song.patterns.p.events)
      .toEqual([[0, "cc", 7, 90], [0, "cc", 1, 10], [480, "cc", 1, 50], [600, "cc", 1, 60], [601, "cc", 1, 20]])
  })
})

describe("Ersetzen, Ein- und Ausstieg, Raster", () => {
  const voll = () => lied([block("b", "p", 0)], { p: pat([0, 480, 960, 1440].map((t): Note => [t, 100, 40, 80])) })
  it("ersetzt nur im Bereich, und nur was darin beginnt, wird aufgenommen", () => {
    const range = { from: 480, to: 1440 }
    const { song } = auf(voll(), take(runde(0, T, [[400, 700, 60], [700, 1700, 61], [1500, 1600, 62]])), { mode: "replace", range })
    expect(klang(song)).toEqual(["0:40", "700:61", "1440:40"])
    expect(song.patterns.p.notes.at(-1)).toEqual([700, 740, 61, 90])
  })
  it("eine Runde ohne Töne löscht nichts, die letzte bespielte gewinnt", () => {
    const { song } = auf(voll(), take(runde(0, T, [[10, 50, 60]]), runde(0, T, [[20, 50, 61]], [], true), runde(0, T, [], [], true)), { mode: "replace" })
    expect(klang(song)).toEqual(["20:61"])
  })
  it("rückt ans Raster des Takts, auch nach einem Taktwechsel und wenn mitten im Takt begonnen wurde", () => {
    const s = lied([], {}, {}, { signature_map: [{ tick: 0, num: 4, den: 4 }, { tick: 1000, num: 4, den: 4 }] })
    expect(klang(auf(s, take(runde(485, 3000, [[490, 600, 60], [985, 1100, 61], [1470, 1600, 62]])), { quantize: { step: 480 } }).song)).toEqual(["480:60", "1000:61", "1480:62"])
    expect(klang(auf(lied(), take(runde(0, 1900, [[1890, 1900, 60]])), { quantize: { step: 480 } }).song)).toEqual(["1920:60"])
  })
  it("zu früh vor dem Loop-Ende landet mit Raster am Loop-Anfang", () => {
    expect(klang(auf(lied(), take(runde(0, T, [[1900, 1915, 60]]), runde(0, T, [], [], true)), { quantize: { step: 480 } }).song)).toEqual(["0:60"])
  })
})

describe("Fassungen", () => {
  const drei = take(runde(0, T, [[0, 9, 60]]), runde(0, T, [], [], true), runde(0, T, [[0, 9, 61]], [], true), runde(0, 700, [[480, 490, 62]], [], true))
  it("je bespielter Runde ein Platz, die letzte steht im Song und ersetzt, was dort lag", () => {
    const { song, slots, dropped } = auf(lied([block("b", "p", 0, 2 * T)], { p: pat([[0, 100, 40, 80]]) }, { slots: { B: "p" } }), drei, { mode: "takes" })
    expect([slots, dropped, klang(song)]).toEqual([["A", "C", "D"], 0, ["480:62", "1920:40"]])
    expect(["A", "C", "D"].map((x) => song.patterns[spur(song).slots![x as "A"]!].notes[0][2])).toEqual([60, 61, 62])
    expect(spur(song).parts.at(-1)!.pattern_id).toBe(spur(song).slots!.D)
  })
  it("zu wenige Plätze: die jüngsten bleiben; keiner frei: nur die letzte im Song, das Ergebnis sagt es", () => {
    const belegt = (n: number) => lied([], { p: pat() }, { slots: Object.fromEntries(SLOTS.slice(0, n).map((x) => [x, "p"])) })
    const knapp = auf(belegt(6), drei, { mode: "takes" }), voll = auf(belegt(8), drei, { mode: "takes" })
    expect([knapp.slots, knapp.dropped, voll.slots, voll.dropped]).toEqual([["G", "H"], 1, [], 2])
    expect([klang(knapp.song), klang(voll.song), spur(voll.song).slots]).toEqual([["480:62"], ["480:62"], spur(belegt(8)).slots])
  })
  it("Einstieg vor dem Loop: Der Anlauf kommt gewöhnlich in den Song", () => {
    const t = take(runde(0, 2 * T, [[100, 200, 50], [T, T + 9, 60]]), runde(T, 2 * T, [[T + 480, T + 490, 61]], [], true))
    const { song, slots } = auf(lied(), t, { mode: "takes" })
    expect([slots, klang(song)]).toEqual([["A", "B"], ["100:50", "2400:61"]])
  })
})

describe("Grenzen", () => {
  it("leere Aufnahme, unbekannte Spur und leerer Bereich: derselbe Song", () => {
    const s = lied([block("b", "p", 0)], { p: pat() })
    for (const mode of ["overdub", "replace", "takes"] as const) {
      expect(recordTake(s, "t", take(), { mode }).song).toBe(s)
      expect(recordTake(s, "t", take(runde(0, T, [])), { mode }).song).toBe(s)
      expect(recordTake(s, "weg", take(runde(0, T, [[0, 9, 60]])), { mode }).song).toBe(s)
      expect(recordTake(s, "t", take(runde(0, T, [[0, 9, 60]])), { mode, range: { from: 480, to: 480 } }).song).toBe(s)
    }
  })
  it("eingefrorene Spur: abgelehnt mit Grund", () => {
    const s = lied([], {}, { frozen: true })
    expect(recordTake(s, "t", take(runde(0, T, [[0, 9, 60]])), { mode: "overdub" })).toEqual({ song: s, refused: "frozen", slots: [], dropped: 0 })
  })
  it("zu viele Noten und zu langer Song: EditError", () => {
    const viel = lied([block("b", "p", 0)], { p: pat(Array.from({ length: LIMITS.notes }, (): Note => [0, 1, 1, 1])) })
    const eine = take(runde(0, T, [[0, 9, 60]]))
    expect(code(() => recordTake(viel, "t", eine, { mode: "overdub" }))).toBe("notes")
    const ende = take(runde(MAX_TICK - 100, MAX_TICK + 100, [[MAX_TICK + 5, MAX_TICK + 9, 60]]))
    for (const mode of ["overdub", "takes"] as const) expect(code(() => recordTake(lied(), "t", ende, { mode }))).toBe("ticks")
  })
})
