// Mitschnitt vom Launchpad als Blöcke im Song, ohne Wiedergabe.
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import { liveSong } from "../studio/liveSong"
import type { MidiEvent, MidiTrack, Part, Pattern, Song } from "../types"
import { captureToSong, overwrite, type Capture, type CaptureSpan } from "./capture"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"
import { isStatePart } from "./seamState"
import { synthStates } from "./synthState.test.helper"

const BAR = 1920
const muster = (length = BAR): Pattern => ({ name: "", kind: "drums", length, grid: { steps: 16, swing: 0 }, events: [], notes: [[0, 100, 36, 90]] })
const block = (id: string, pattern_id: string, tick_start: number, length: number, offset = 0): Part => ({ id, pattern_id, tick_start, length, offset, mute: false })
const spur = (id: string, parts: Part[], more: Partial<MidiTrack> = {}) => ({ id, kind: "midi", transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" }, slots: { A: "a", B: "b" }, parts, ...more }) as unknown as MidiTrack
const lied = (...tracks: MidiTrack[]) => ({ sections: [], chords: [], tempo_map: [], signature_map: [], tracks, patterns: { p: muster(8 * BAR), a: muster(), b: muster(2 * BAR), state1: { ...muster(1), notes: [], events: [[0, "cc", 7, 90]] } } }) as unknown as Song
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

describe("Regler", () => {
  const KOPF: MidiEvent[] = [[0, "cc", 7, 120], [0, "cc", 0, 8], [0, "program", 56], [900, "bend", 9000], [1000, "cc", 64, 127], [1000, "cc", 74, 20], [5 * BAR, "cc", 7, 60]]
  const song = (kopf: MidiEvent[], a: MidiEvent[]): Song => {
    const s = lied(spur("t", [block("b1", "p", 0, 8 * BAR)]))
    return { ...s, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], patterns: { ...s.patterns, p: { ...s.patterns.p, events: kopf }, a: { ...s.patterns.a, events: a } } }
  }
  const stand = (s: Song) => synthStates(s.tracks[0] as MidiTrack, flattenSong(s)[0].events, [0, 1, 2, 3, 4, 5, 6].flatMap((t) => [0, 480, 950, 1500].map((x) => (t * BAR + x) / 960 + 1e-6)))
  it.each<[string, MidiEvent[], MidiEvent[], number]>([
    ["Pads am Songanfang", KOPF, [], 0], ["Pads mitten im Song", KOPF, [], 1], ["Pad mit eigenen Reglern", KOPF, [[0, "cc", 7, 50], [500, "cc", 91, 100], [700, "program", 3]], 1],
    ["nur der Pad hat Regler", [], [[500, "cc", 7, 50]], 1],
  ])("%s: Lautstärke, Klang und Pedal stehen überall wie beim Spielen, auch danach", (_, kopf, a, erster) => {
    const s = song(kopf, a), von = erster * BAR, segments = [{ from: von, slot: "A" as const }, { from: von + BAR, slot: "B" as const }, { from: von + 2 * BAR, slot: null }]
    const live = liveSong(s, new Map([["t", { segments: erster ? [{ from: 0, slot: null }, ...segments] : segments }]]), null)
    const n = captureToSong(s, mit(stueck(von, von + BAR, "A"), stueck(von + BAR, von + 2 * BAR, "B")))
    expect(stand(n)).toEqual(stand(live))
    const again = captureToSong(n, mit(stueck(von + BAR, von + 2 * BAR, "A")))
    expect(stand(again).slice(4 * (erster + 2))).toEqual(stand(s).slice(4 * (erster + 2)))
    const ids = (again.tracks[0] as MidiTrack).parts.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(Object.keys(again.patterns).filter((id) => id.startsWith("state") && id !== "state1").every((id) => (again.tracks[0] as MidiTrack).parts.some((p) => p.pattern_id === id && isStatePart(again.patterns, p)))).toBe(true)
  })
})
