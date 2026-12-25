// Noten auf dem Blatt setzen, ziehen und in der Länge ändern, ohne Browser.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { songToScore } from "../../score/songScore"
import type { MidiTrack, Note, Pattern, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { chooseNotes, chosenNotes, clearNotes } from "../piano/noteSelection"
import { useStudio } from "../store"
import { fitTicks, moveOnSheet, visibleRange } from "./sheetMoves"
import { snapTick } from "./sheetPoints"
import { penStep, valueTicks } from "./sheetTool"
import { placeNote, setLength, stretchOnSheet } from "./sheetWrite"

const A: Note = [7, 460, 60, 90], B: Note = [960, 480, 64, 90]
const song = (more: object = {}, part: object = {}, pattern: object = {}) => ({
  id: "s1", title: "T", version: 1, key: "C", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], score: { texts: [] },
  patterns: { p: { name: "", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [A, B], events: [], ...pattern } },
  tracks: [{ id: "a", kind: "midi", name: "a", color: null, mute: false, solo: false, transpose: 2, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
    parts: [{ id: "a1", pattern_id: "p", tick_start: 0, length: 3840, offset: 0, mute: false, ...part }], ...more }],
}) as unknown as Song
const s = () => useStudio.getState(), notes = (id = "p") => s().song!.patterns[id].notes, track = () => s().song!.tracks[0] as MidiTrack
const score = () => songToScore(s().song!, { trackId: null, grid: null, spare: true })!
const open = async (x: Song) => { useStudio.setState({ status: "saved", song: null }); await s().adopt("p1", x); clearNotes() }
beforeEach(async () => { vi.useFakeTimers(); vi.setSystemTime(Date.now() + 60_000); await open(song()) })

describe("Setzen", () => {
  it("in der Wiederholung und auf der transponierten Spur trifft es die gespeicherte Stelle", () => {
    expect(placeNote(score().bars, "a", 1920 + 480, 69, 240)).toBe("done"); expect(notes()).toEqual([A, B, [480, 240, 67, 100]]); expect([...chosenNotes()]).toEqual([notes()[2]])
    s().undo(); expect(notes()).toEqual([A, B])
  })
  it("ohne Block entsteht einer über den Takt, zusammen ein Schritt", () => {
    expect(placeNote(score().bars, "a", 3840 + 960, 62, 1920)).toBe("done"); const part = track().parts[1]
    expect([part.tick_start, part.length, notes(part.pattern_id), s().past.length]).toEqual([3840, 1920, [[960, 960, 60, 100]], 1]); s().undo(); expect(track().parts).toHaveLength(1)
  })
  it("wo man sie nicht sähe oder die Spur nicht darf, geschieht nichts und der Grund steht da", async () => {
    const versuch = () => [placeNote(score().bars, "a", 480, 69, 240), useEditNotice.getState().hint, s().past.length]
    await open(song({}, { mute: true })); expect(versuch()).toEqual(["score_muted", "score_muted", 0])
    await open(song({}, {}, { grid: { steps: 16, swing: 0, rows: { 67: { mute: true } } } })); expect(versuch()).toEqual(["score_muted", "score_muted", 0])
    await open(song({ frozen: true })); expect(versuch()).toEqual(["frozen", "frozen", 0])
    await open(song()); expect(placeNote(score().bars, "a", 0, 1, 240)).toBe("score_range")
  })
  it("Raster je Notenwert, im verkürzten Takt nie dahinter", () => {
    expect([valueTicks({ base: 4, kind: "dotted" }), valueTicks({ base: 8, kind: "triplet" }), penStep(null, { base: 32, kind: "plain" }), penStep("1/8", { base: 32, kind: "plain" }), penStep(null, { base: 8, kind: "triplet" })]).toEqual([720, 160, 60, 240, 160])
    expect([snapTick(score().bars, 1900, 480), snapTick(score().bars, 1930, 480), snapTick(score().bars, 250, 160)]).toEqual([1440, 1920, 320])
  })
})

describe("Ziehen und Länge", () => {
  it("bleibt im sichtbaren Teil, in ganzen Rasterschritten", () => {
    const set = new Set([A, B]); expect([fitTicks(-240, 240, set, [0, 1920]), fitTicks(960, 240, set, [0, 1920]), fitTicks(480, 240, set, [0, 1920])]).toEqual([0, 720, 480])
    const part = track().parts[0], pattern = s().song!.patterns.p; expect([visibleRange(part, pattern), visibleRange({ ...part, offset: 480, length: 960 }, pattern)]).toEqual([[0, 1920], [480, 1440]])
  })
  it("Stufen der Tonart, Halbtöne, und beim Schlagzeug halten alle am Rand an", () => {
    const pattern = s().song!.patterns.p, key = { fifths: 2, minor: false }, pitches = (p: Pattern, t: MidiTrack, steps: number, chromatic = false) => moveOnSheet(p, new Set(p.notes), { ticks: 0, steps, chromatic }, t, key).notes.map((n) => n[2])
    expect([pitches(pattern, track(), 1), pitches(pattern, track(), 1, true)]).toEqual([[62, 65], [61, 65]])
    const drums = { ...track(), transpose: 0, instrument: { ...track().instrument, drums: true } }, kit = { ...pattern, notes: [[0, 60, 36, 90], [0, 60, 42, 90]] as Note[] }
    expect([pitches(kit, drums, 1), pitches(kit, drums, 5), pitches(kit, drums, 0)]).toEqual([[41, 49], [41, 49], [36, 42]])
  })
  it("Länge setzen und schrittweise ändern", () => {
    chooseNotes("p", [notes()[0]]); expect(setLength(score(), 720)).toBe("done"); expect(notes()[0]).toEqual([7, 720, 60, 90]); vi.advanceTimersByTime(5000)
    stretchOnSheet(score(), 120); stretchOnSheet(score(), 120); expect([notes()[0][1], s().past.length]).toEqual([960, 2]); expect(notes()[1]).toEqual(B)
  })
})
