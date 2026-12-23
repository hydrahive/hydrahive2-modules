import { describe, expect, it } from "vitest"
import type { Note, Part, Song } from "../types"
import { beatPattern } from "./startBeats"
import { placeBeat } from "./placeBeat"

const block = (id: string, pattern_id: string, tick_start: number, length: number, offset = 0): Part => ({ id, pattern_id, tick_start, length, offset, mute: false })
const muster = (length: number, name = "", notes: Note[] = []) =>
  ({ name, kind: "notes", length, grid: { steps: 16, swing: 0, rows: { 36: { mute: true } } }, notes, events: [[0, "cc", 7, 90], [5000, "cc", 7, 1]] })
const lied = (...parts: Part[]) => ({
  patterns: { p: muster(1920), q: muster(1920, "Mein Beat", [[0, 10, 40, 9]]) }, chords: [], sections: [], tempo_map: [], signature_map: [],
  tracks: [{ id: "a", kind: "midi", parts }, { id: "x", kind: "audio", clips: [] }],
}) as unknown as Song
const teile = (s: Song) => (s.tracks[0] as unknown as { parts: Part[] }).parts.map((p) => [p.id, p.tick_start, p.length, p.offset])

describe("Start-Beat in einen Block legen", () => {
  it("Noten und Raster kommen vom Beat, Regler und ein eigener Name bleiben", () => {
    const s = lied(block("b1", "p", 0, 1920), block("b2", "q", 9600, 1920))
    const n = placeBeat(placeBeat(s, "b1", "rock", "Rock"), "b2", "waltz", "Walzer")
    const rock = beatPattern("rock")
    expect(n.patterns.p).toMatchObject({ name: "Rock", kind: "drums", length: 3840, grid: rock.grid, notes: rock.notes, events: [[0, "cc", 7, 90]] })
    expect(n.patterns.p.grid.rows).toBeUndefined()
    expect([n.patterns.q.name, n.patterns.q.length, n.tracks[1] === s.tracks[1]]).toEqual(["Mein Beat", 2880, true])
  })
  it("ein Block über genau ein Pattern wächst mit, aber nie in den nächsten hinein und nie kürzer", () => {
    expect(teile(placeBeat(lied(block("b1", "p", 0, 1920)), "b1", "rock", ""))).toEqual([["b1", 0, 3840, 0]])
    expect(teile(placeBeat(lied(block("b1", "p", 0, 1920), block("b2", "q", 2400, 1920)), "b1", "rock", ""))[0]).toEqual(["b1", 0, 2400, 0])
    expect(teile(placeBeat(lied(block("b1", "p", 0, 1920)), "b1", "house", ""))).toEqual([["b1", 0, 1920, 0]])
  })
  it("ein längerer oder versetzter Block behält seine Länge und beginnt mit der Eins", () => {
    expect(teile(placeBeat(lied(block("b1", "p", 0, 9600)), "b1", "rock", ""))).toEqual([["b1", 0, 9600, 0]])
    expect(teile(placeBeat(lied(block("b1", "p", 480, 1920, 960)), "b1", "rock", ""))).toEqual([["b1", 480, 1920, 0]])
  })
  it("ohne den Block bleibt der Song derselbe", () => {
    const s = lied(block("b1", "p", 0, 1920))
    expect(placeBeat(s, "fehlt", "rock", "")).toBe(s)
  })
})
