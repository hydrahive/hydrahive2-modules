// Vorgeschlagenen Songablauf übernehmen. Verglichen wird, welche Noten wo klingen (core/place.ts).
import { describe, expect, it } from "vitest"
import { Budget, placeTrack } from "../core/place"
import type { MidiTrack, Note, Pattern, Section, Song } from "../types"
import { arrangementProblem, isArrangement, placesOf, withArrangement, type ArrangementProposal } from "./arrangement"
import { EditError, editErrorText } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"
import { deleteSection, duplicateSection, renameSection, resizeSection } from "./sections"
import { addTrack } from "./tracks"

const T = 1920
/** Ein Ton je Takt, seine Höhe nennt den Takt: 60 ist der erste. */
const muster = (takte: number): Pattern =>
  ({ name: "P", kind: "notes", length: takte * T, grid: { steps: 16, swing: 0 }, notes: Array.from({ length: takte }, (_, i): Note => [i * T, 480, 60 + i, 90]), events: [] })
const teil = (id: string, von: number, bis: number): Section => ({ id, name: id.toUpperCase(), kind: "verse", tick_start: von * T, tick_end: bis * T, lyrics_section: null })
const leer = {
  title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [{ tick: 3 * T, name: "Am" }], master: {},
  sections: [], patterns: { p: muster(8) }, tracks: [], lyrics: { ref: null }, score: { ref: null },
} as unknown as Song
/** Takt 1 Vorlauf, Takt 2 und 3 „a“, Takt 4 „b“, Takt 5 Lücke, Takt 6 „c“, Takt 7 und 8 dahinter */
const lied = (mehr: Partial<Song> = {}): Song => {
  const s = addTrack(addTrack(leer, { kind: "midi", name: "Bass" }), { kind: "midi", name: "Leer" })
  const parts = [{ id: "b1", pattern_id: "p", tick_start: 0, length: 8 * T, offset: 0, mute: false }]
  return { ...s, tracks: s.tracks.map((t, i) => (i === 0 ? { ...t, parts } as MidiTrack : t)), sections: [teil("a", 1, 3), teil("b", 3, 4), teil("c", 5, 6)], ...mehr }
}
const vorschlag = (order: string[], s = lied()): ArrangementProposal => ({
  id: "v", state: "open", kind: "arrangement", title: "Neu", reason: "", song_version: 1, order, updated_at: "",
  origin: { agent_id: "", agent: "", session_id: "", user: "", created_at: "" }, sections: s.sections.map(({ id, name, tick_start, tick_end }) => ({ id, name, tick_start, tick_end })),
})
/** Welcher alte Takt an welcher Stelle klingt */
const takte = (s: Song) => placeTrack(s.patterns, s.tracks[0] as MidiTrack, new Budget()).notes.sort((a, b) => a.start - b.start).map((n) => {
  expect(n.start % T).toBe(0)
  return [n.start / T + 1, n.pitch - 59]
})
const folge = (s: Song) => { const t = takte(s); expect(t.map(([wo]) => wo)).toEqual(t.map((_, i) => i + 1)); return t.map(([, alt]) => alt) }
const namen = (s: Song) => s.sections.map((x) => [x.name, x.tick_start / T + 1])
const code = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof EditError ? e.code : e } return "ging" }

describe("Vorgeschlagener Ablauf", () => {
  it("umstellen: Vorlauf bleibt vorn, der Rest hinten, die Lücke geht mit dem Abschnitt davor", () => {
    const n = withArrangement(lied(), vorschlag(["b", "a", "c"]))
    expect(folge(n)).toEqual([1, 4, 5, 2, 3, 6, 7, 8])
    expect(namen(n)).toEqual([["B", 2], ["A", 4], ["C", 6]])
    expect(n.chords.filter((c) => c.name === "Am").map((c) => c.tick / T + 1)).toEqual([2, 6])
  })
  it("wiederholen und weglassen", () => {
    const n = withArrangement(lied(), vorschlag(["c", "a", "c"]))
    expect(folge(n)).toEqual([1, 6, 2, 3, 6, 7, 8])
    expect(namen(n)).toEqual([["C", 2], ["A", 3], ["C", 5]])
    expect(new Set(n.sections.map((s) => s.id)).size).toBe(3)
    expect(folge(withArrangement(lied(), vorschlag(["b", "b"])))).toEqual([1, 4, 5, 4, 5, 7, 8])
  })
  it("dasselbe wie von Hand verdoppelt oder gelöscht", () => {
    const s = lied()
    expect(withArrangement(s, vorschlag(["a", "a", "b", "c"]))).toEqual(duplicateSection(s, "a"))
    expect(withArrangement(s, vorschlag(["b", "c"]))).toEqual(deleteSection(s, "a"))
  })
  it("Unverändertes behält seine Objekte, derselbe Ablauf ergibt denselben Song", () => {
    const s = lied(), n = withArrangement(s, vorschlag(["b", "a", "c"]))
    expect([n.tracks[1] === s.tracks[1], n.patterns.p === s.patterns.p, n.tempo_map === s.tempo_map, n.signature_map === s.signature_map, n.master === s.master]).toEqual(Array(5).fill(true))
    expect(withArrangement(s, vorschlag(["a", "b", "c"]))).toBe(s)
    expect(folge(withArrangement({ ...s, sections: [...s.sections].reverse() }, vorschlag(["b", "a", "c"])))).toEqual(folge(n))
  })
})

describe("Stellen im Ablauf und im Song", () => {
  it("jeder Takt des Ablaufs zeigt auf den Takt im Song, der dort klingt", () => {
    for (const order of [["b", "a", "c"], ["c", "a", "c"], ["b", "b"], ["a", "a", "b", "c"], ["c"]]) {
      const v = vorschlag(order), p = placesOf(v), n = withArrangement(lied(), v)
      expect(takte(n).map(([wo]) => p.shown((wo - 1) * T + 7) / T + 1 - 7 / T)).toEqual(takte(n).map(([, alt]) => expect.closeTo(alt, 6)))
      expect(p.starts).toEqual(n.sections.map((s) => s.tick_start))
    }
  })
  it("zurück: die nächste Stelle, wenn sie mehrmals vorkommt, und was danach kommt, wenn sie wegfällt", () => {
    const p = placesOf(vorschlag(["c", "a", "c"]))
    expect([p.heard(5 * T, 0), p.heard(5 * T, 9 * T), p.heard(5 * T + 9, 9 * T)]).toEqual([T, 4 * T, 4 * T + 9])
    expect([p.heard(3 * T, 0) / T, p.heard(7 * T, 0) / T, p.heard(0, 0)]).toEqual([1, 6, 0])
    expect([placesOf(vorschlag(["a", "c", "b"])).same / T, p.same / T, placesOf(vorschlag(["a", "b", "c"])).same]).toEqual([3, 1, Infinity])
  })
})

describe("Der Song hat sich geändert", () => {
  it("umbenannt, verschoben, gelöscht, neu, andere ID: Fehler, und der Song bleibt", () => {
    const s = lied(), v = vorschlag(["b", "a", "c"])
    const anders = [
      renameSection(s, "a", "Neu"), resizeSection(s, "c", { tick_end: 7 * T }), deleteSection(s, "b"), { ...s, sections: s.sections.slice(1) }, { ...s, sections: [] },
      { ...s, sections: [...s.sections, teil("d", 6, 7)] }, { ...s, sections: s.sections.map((x) => (x.id === "a" ? { ...x, id: "z" } : x)) },
    ]
    for (const x of anders) {
      const vorher = structuredClone(x)
      expect([code(() => withArrangement(x, v)), arrangementProblem(x, v)?.code, x]).toEqual(["proposal_sections", "proposal_sections", vorher])
    }
    expect(arrangementProblem(s, v)).toBeNull()
  })
  it("Noten, Klang und Art eines Abschnitts dürfen sich ändern", () => {
    const s = lied({ patterns: { p: muster(4) } }), art = { ...s, sections: s.sections.map((x) => ({ ...x, kind: "chorus" as const })) }
    expect([arrangementProblem(art, vorschlag(["b"])), folge(withArrangement(s, vorschlag(["b"])))]).toEqual([null, [1, 4, 1, 3, 4]])
  })
  it("Grenzen: zu lang, zu viele Abschnitte, unbekannte ID", () => {
    const weit = lied({ tracks: [], chords: [], sections: [{ ...teil("a", 0, 1), tick_end: MAX_TICK / 2 }, { ...teil("b", 0, 1), tick_start: MAX_TICK / 2, tick_end: MAX_TICK }] })
    expect([
      code(() => withArrangement(weit, vorschlag(["a", "b", "b"], weit))), code(() => withArrangement(weit, vorschlag(["b", "a"], weit))),
      code(() => withArrangement(lied(), vorschlag(Array(LIMITS.sections + 1).fill("a")))), code(() => withArrangement(lied(), vorschlag(["x"]))),
    ]).toEqual(["ticks", "ging", "sections", "proposal_sections"])
  })
  it("der Grund steht in beiden Sprachen da, und die Arten sind zu unterscheiden", () => {
    const fehler = new EditError("proposal_sections", 0)
    expect([editErrorText(fehler, "de"), editErrorText(fehler, "en")]).toEqual([expect.stringContaining("Abschnitte"), expect.stringContaining("sections")])
    expect([isArrangement(vorschlag(["a"])), isArrangement({ kind: "bass" })]).toEqual([true, false])
  })
})
