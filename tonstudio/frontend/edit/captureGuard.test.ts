import { describe, expect, it } from "vitest"
import type { MidiTrack, Note, Part, Pattern, Song } from "../types"
import { touchedBars } from "./captureGuard"

const BAR = 1920
const muster = (length: number, ...notes: Note[]): Pattern => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, events: [], notes })
const block = (id: string, pattern_id: string, tick_start: number, length: number): Part => ({ id, pattern_id, tick_start, length, offset: 0, mute: false })
const lied = (parts: Part[], patterns: Song["patterns"], slots?: MidiTrack["slots"]) => ({ signature_map: [{ tick: 0, num: 4, den: 4 }], patterns, tracks: [{ id: "t", kind: "midi", parts, slots }] }) as unknown as Song
const takte = (a: Song, b: Song) => touchedBars(a, b, "t").map(({ from, to }) => [from / BAR, to / BAR])
const p = muster(8 * BAR, [0, 240, 60, 100], [3 * BAR, 240, 60, 100])
const alt = lied([block("b", "p", 0, 8 * BAR)], { p })

describe("touchedBars", () => {
  it("nur Takte mit neuen, geänderten oder gelöschten Noten, auch wenn der Block ein eigenes Pattern bekommt", () => {
    const neu = (...notes: Note[]) => lied([block("b2", "q", 0, 8 * BAR)], { p, q: muster(8 * BAR, ...notes) })
    expect(takte(alt, alt)).toEqual([])
    expect(takte(alt, neu(...p.notes))).toEqual([])
    expect(takte(alt, neu(...p.notes, [BAR + 100, BAR, 72, 90]))).toEqual([[1, 3]])
    expect(takte(alt, neu(p.notes[0], [3 * BAR, 240, 60, 50]))).toEqual([[3, 4]])
    expect(takte(alt, neu(p.notes[0]))).toEqual([[3, 4]])
    expect(takte(alt, neu(...p.notes, [0, 240, 60, 100]))).toEqual([[0, 1]])
  })
  it("geteilt oder verschoben: gezählt wird, was wo klingt", () => {
    expect(takte(alt, lied([block("b", "p", 0, 4 * BAR), { ...block("c", "p", 4 * BAR, 4 * BAR), offset: 4 * BAR }], { p }))).toEqual([])
    expect(takte(alt, lied([block("b", "p", BAR, 7 * BAR)], { p }))).toEqual([[0, 2], [3, 5]])
  })
  it("das Pattern eines Pads beim Spielen geändert: Der Song gilt als unverändert", () => {
    const auf = (note: Note) => lied([block("b", "a", 0, 4 * BAR)], { a: muster(BAR, note) }, { A: "a" })
    expect(takte(auf([0, 240, 60, 100]), auf([480, 240, 60, 100]))).toEqual([])
  })
})
