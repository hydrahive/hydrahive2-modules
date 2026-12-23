import { expect, it } from "vitest"
import type { Note, Pattern, Song } from "../types"
import { LIMITS } from "./limits"
import { withNotes } from "./noteList"

const muster = (...notes: Note[]): Pattern => ({ name: "", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes, events: [] })
const lied = () => ({ patterns: { p: muster([0, 240, 60, 90]), q: muster() }, tracks: [], sections: [], chords: [], tempo_map: [], signature_map: [] }) as unknown as Song

it("setzt Noten, ohne andere Patterns oder unveränderte Songs anzufassen", () => {
  const s = lied(), [alt] = s.patterns.p.notes, neu: Note = [480, 240, 64, 90]
  const n = withNotes(s, "p", [alt, neu])
  expect(n.patterns.p.notes).toEqual([alt, neu])
  expect([n.patterns.p.notes[0] === alt, n.patterns.q === s.patterns.q, s.patterns.p.notes.length]).toEqual([true, true, 1])
  expect([withNotes(s, "p", s.patterns.p.notes) === s, withNotes(s, "fehlt", [neu]) === s]).toEqual([true, true])
})

it("zu viele Noten werden abgelehnt", () => {
  expect(() => withNotes({ ...lied(), tracks: [{ kind: "midi", parts: [{ pattern_id: "p" }] }] } as unknown as Song, "p", new Array(LIMITS.notes + 1).fill([0, 1, 60, 90]))).toThrow("Noten")
})
