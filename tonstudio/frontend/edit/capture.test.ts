// Mitschnitt vom Launchpad als Blöcke im Song, ohne Wiedergabe.
import { describe, expect, it } from "vitest"
import type { MidiTrack, Part, Pattern, Song } from "../types"
import { captureToSong, overwrite, type Capture, type CaptureSpan } from "./capture"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"

const BAR = 1920
const muster = (length = BAR): Pattern => ({ name: "", kind: "drums", length, grid: { steps: 16, swing: 0 }, events: [], notes: [[0, 100, 36, 90]] })
const block = (id: string, pattern_id: string, tick_start: number, length: number, offset = 0): Part => ({ id, pattern_id, tick_start, length, offset, mute: false })
const spur = (id: string, parts: Part[], more: Partial<MidiTrack> = {}) => ({ id, kind: "midi", slots: { A: "a", B: "b" }, parts, ...more }) as unknown as MidiTrack
const lied = (...tracks: MidiTrack[]) => ({ sections: [], chords: [], tempo_map: [], signature_map: [], tracks, patterns: { p: muster(8 * BAR), a: muster(), b: muster(2 * BAR), state1: { ...muster(1), notes: [] } } }) as unknown as Song
const stueck = (from: number, to: number, slot: CaptureSpan["slot"], origin = from): CaptureSpan => ({ from, to, slot, origin })
const mit = (...spans: CaptureSpan[]): Capture => new Map([["t", spans]])
const lage = (s: Song, i = 0) => (s.tracks[i] as MidiTrack).parts.map((p) => [p.pattern_id, p.tick_start, p.length, p.offset])

describe("captureToSong", () => {
  const s = lied(spur("t", [block("b1", "p", 0, 8 * BAR)]), spur("x", [block("b2", "p", 0, 8 * BAR)]))
  it("Geister-Kopien ab der Umschaltstelle, Stille macht Platz, Angeschnittenes behält seinen Rest, anderes sind dieselben Objekte", () => {
    const vorher = JSON.stringify(s), n = captureToSong(s, mit(stueck(BAR, 4 * BAR, "A"), stueck(4 * BAR, 5 * BAR, "stop"), stueck(5 * BAR, 6 * BAR, "B")))
    expect(lage(n)).toEqual([["p", 0, BAR, 0], ["p", 6 * BAR, 2 * BAR, 6 * BAR], ["a", BAR, 3 * BAR, 0], ["b", 5 * BAR, BAR, 0]])
    expect([n.patterns === s.patterns, n.tracks[1] === s.tracks[1], JSON.stringify(s) === vorher]).toEqual([true, true, true])
    expect(new Set((n.tracks[0] as MidiTrack).parts.map((p) => p.id)).size).toBe(4)
  })
  it("Wo der Song weiterlief, bleiben die Blöcke; Stand-Blöcke bleiben vorn", () => {
    const stand = lied(spur("t", [block("state1", "state1", BAR, 1), block("b1", "p", 0, 8 * BAR)]))
    expect(lage(captureToSong(stand, mit(stueck(0, BAR, null), stueck(BAR, 2 * BAR, "A"), stueck(2 * BAR, 3 * BAR, null)))))
      .toEqual([["state1", BAR, 1, 0], ["p", 0, BAR, 0], ["p", 2 * BAR, 6 * BAR, 2 * BAR], ["a", BAR, BAR, 0]])
  })
  it("Fehlt der Anfang, steht das Pattern trotzdem an der gespielten Stelle", () => {
    expect(lage(captureToSong(s, mit(stueck(BAR, 2 * BAR, "B", 0)))).at(-1)).toEqual(["b", BAR, BAR, BAR])
  })
  it("ohne gespielten Platz, auf eingefrorener Spur oder zweimal dasselbe: derselbe Song", () => {
    expect(captureToSong(s, mit(stueck(0, BAR, "stop"), stueck(BAR, 2 * BAR, null)))).toBe(s)
    expect(captureToSong(s, new Map())).toBe(s)
    const eis = lied(spur("t", [], { frozen: true }))
    expect(captureToSong(eis, mit(stueck(0, BAR, "A")))).toBe(eis)
    const n = captureToSong(s, mit(stueck(0, BAR, "A")))
    expect(captureToSong(n, mit(stueck(0, BAR, "A")))).toBe(n)
  })
  it("hinter dem Songende wird der Song länger, zu lang oder zu viele Blöcke: EditError", () => {
    expect(lage(captureToSong(s, mit(stueck(9 * BAR, 20 * BAR, "A")))).at(-1)).toEqual(["a", 9 * BAR, 11 * BAR, 0])
    expect(() => captureToSong(s, mit(stueck(0, MAX_TICK + 1, "A")))).toThrow(EditError)
    expect(() => captureToSong(s, mit(...Array.from({ length: LIMITS.parts }, (_, i) => stueck(i * 10, i * 10 + 10, i % 2 ? "A" : "B"))))).toThrow(EditError)
  })
  it("ein späterer Durchlauf ersetzt nur, was er überdeckt", () => {
    expect(overwrite([stueck(0, 4 * BAR, "A")], [stueck(BAR, 2 * BAR, "B")], BAR, 2 * BAR)).toEqual([stueck(0, BAR, "A"), stueck(BAR, 2 * BAR, "B"), stueck(2 * BAR, 4 * BAR, "A", 0)])
  })
})
