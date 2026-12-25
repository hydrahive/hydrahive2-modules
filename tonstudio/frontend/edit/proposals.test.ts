// Vorschläge übernehmen. Ob es klingt wie gemeint, zeigen die ausgeschriebenen Noten aus core/place.ts.
import { describe, expect, it } from "vitest"
import { Budget, placeTrack } from "../core/place"
import type { MidiTrack, Note, Pattern, Song } from "../types"
import { EditError } from "./errors"
import { LIMITS, MAX_TICK } from "./limits"
import { heardProposal, placeProposal, targetProblem, withProposal, type Proposal, type ProposalTarget } from "./proposals"
import { addTrack } from "./tracks"

const muster = (notes: Note[], rows?: Pattern["grid"]["rows"]): Pattern =>
  ({ name: "P", kind: "notes", length: 960, grid: { steps: 4, swing: 0, ...(rows && { rows }) }, notes, events: [] })
const leer = {
  title: "T", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], master: {},
  patterns: { p1: muster([[0, 480, 60, 100]]) }, tracks: [], lyrics: { ref: null }, score: { ref: null },
} as unknown as Song
/** t1 Bass mit einem Block, t2 Schlagzeug, t3 Audio */
function lied(bass: Partial<MidiTrack> = {}): Song {
  const s = (["midi", "drums", "audio"] as const).reduce((x, kind) => addTrack(x, { kind, name: kind }), leer)
  const parts = [{ id: "b1", pattern_id: "p1", tick_start: 0, length: 960, offset: 0, mute: false }]
  return { ...s, tracks: s.tracks.map((t) => (t.id === "t1" ? { ...t, parts, ...bass } as MidiTrack : t)) }
}
const ziel = (mehr: Partial<ProposalTarget> = {}): ProposalTarget => ({ track_id: "t1", new_track: null, transpose: 0, velocity_offset: 0, ...mehr })
const vorschlag = (target = ziel(), notes: Note[] = [[0, 240, 40, 90], [480, 240, 47, 126, { r: 2 }]], mehr: Partial<Proposal> = {}): Proposal => ({
  id: "v", state: "open", kind: "bass", title: "Lauf", reason: "", target, tick_start: 1920, length: 1920, song_version: 1, pattern: muster(notes),
  origin: { agent_id: "", agent: "", session_id: "", user: "", created_at: "" }, updated_at: "", ...mehr,
})
const spur = (s: Song, id: string) => s.tracks.find((t) => t.id === id) as MidiTrack
const klang = (s: Song, id: string, ab = 1920) =>
  placeTrack(s.patterns, spur(s, id), new Budget()).notes.filter((n) => n.start >= ab).map((n) => [n.start, n.end, n.pitch, n.velocity])
const code = (fn: () => unknown) => { try { fn() } catch (e) { return e instanceof EditError ? e.code : e } return "ging" }

describe("Vorschlag übernehmen", () => {
  it("ein neuer Block mit eigenem Pattern, wiederholt bis zu seiner Länge; alles andere bleibt dasselbe Objekt", () => {
    const s = lied(), v = vorschlag(), { song: n, trackId, part } = placeProposal(s, v)
    expect([trackId, part]).toEqual(["t1", { id: "b2", pattern_id: "p2", tick_start: 1920, length: 1920, offset: 0, mute: false }])
    expect(spur(n, "t1").parts).toEqual([spur(s, "t1").parts[0], part])
    expect([n.patterns.p1 === s.patterns.p1, n.patterns.p2 === v.pattern, spur(n, "t1").parts[0] === spur(s, "t1").parts[0]]).toEqual([true, true, true])
    expect([n.tracks[1] === s.tracks[1], n.tracks[2] === s.tracks[2], n.tempo_map === s.tempo_map, Object.keys(s.patterns)]).toEqual([true, true, true, ["p1"]])
    expect(klang(n, "t1")).toEqual([1920, 2880].flatMap((a) => [[a, a + 240, 40, 90], [a + 480, a + 600, 47, 126], [a + 600, a + 720, 47, 126]]))
  })
  it("neue Spur mit Name, Klang und Schlagzeug am Ende der Liste", () => {
    const neu = (drums: boolean) => ziel({ track_id: null, new_track: { name: "Tiefe <b>", program: 33, drums } })
    const n = withProposal(lied(), vorschlag(neu(false)))
    expect(n.tracks[3]).toMatchObject({ id: "t4", name: "Tiefe <b>", role: "bass", instrument: { soundfont: "builtin", program: 33, drums: false }, parts: [{ tick_start: 1920 }] })
    expect(withProposal(lied(), vorschlag(neu(true))).tracks[3]).toMatchObject({ role: "drums", instrument: { program: 33, drums: true } })
    expect(klang(n, "t4")).toHaveLength(6)
  })
  it("klingt wie gemeint, auch wenn Transponieren und Anschlag der Spur inzwischen anders stehen", () => {
    const vorher = lied({ transpose: 3, velocity_offset: 10 }), v = vorschlag(ziel({ transpose: 3, velocity_offset: 10 }), undefined, { pattern: muster([[0, 240, 40, 90], [480, 240, 47, 60]], { 40: { swing: 0.5 } }) })
    const gemeint = klang(withProposal(vorher, v), "t1")
    for (const jetzt of [{ transpose: -12, velocity_offset: -20 }, { transpose: 0, velocity_offset: 0 }, { transpose: 3, velocity_offset: 40 }]) {
      expect(klang(withProposal(lied(jetzt), v), "t1")).toEqual(gemeint)
    }
    const n = withProposal(lied({ transpose: 5, velocity_offset: 10 }), v)
    expect([n.patterns.p2.grid.rows, v.pattern.notes[0][2], n.patterns.p2.notes[0]]).toEqual([{ 38: { swing: 0.5 } }, 40, [0, 240, 38, 90]])
  })
  it("Noten auf eigenen Samples bleiben auf ihrem Sample", () => {
    const pads = { 36: { source_rel: "a.wav" } } as unknown as MidiTrack["pads"]
    expect(withProposal(lied({ transpose: 2, pads }), vorschlag(ziel(), [[0, 1, 36, 90], [0, 1, 50, 90]])).patterns.p2.notes.map((x) => x[2])).toEqual([36, 48])
    expect(code(() => withProposal(lied({ transpose: 2, pads }), vorschlag(ziel(), [[0, 1, 38, 90]])))).toBe("proposal_pitch")
  })
  it("sagt, warum es nicht geht, und lässt den Song in Ruhe", () => {
    const s = lied(), voll = { ...s, patterns: { p1: muster(Array(LIMITS.notes - 1).fill([0, 1, 60, 1])) } }
    expect([
      code(() => withProposal(s, vorschlag(ziel({ track_id: "weg" })))), code(() => withProposal(s, vorschlag(ziel({ track_id: "t3" })))),
      code(() => withProposal(lied({ frozen: true }), vorschlag())), code(() => withProposal(voll, vorschlag())),
      code(() => withProposal(s, vorschlag(ziel(), undefined, { tick_start: MAX_TICK }))),
      code(() => withProposal(lied({ transpose: -100 }), vorschlag())), code(() => withProposal(lied({ transpose: 60 }), vorschlag(ziel({ transpose: 90 })))),
    ]).toEqual(["proposal_track", "proposal_audio", "proposal_frozen", "notes", "ticks", "proposal_pitch", "proposal_pitch"])
    expect([targetProblem(s, ziel()), targetProblem(s, ziel({ track_id: "weg" }))?.code]).toEqual([null, "proposal_track"])
  })
})

describe("Vorschlag anhören", () => {
  it("klingt mit, auch auf einer stummen Spur und neben Solo; allein klingt nur er", () => {
    const s = lied({ mute: true }), solo = { ...lied(), tracks: lied().tracks.map((t) => (t.id === "t2" ? { ...t, solo: true } : t)) }
    expect(spur(heardProposal(s, vorschlag(), false), "t1")).toMatchObject({ mute: false, solo: false })
    const neben = heardProposal(solo, vorschlag(), false)
    expect([spur(neben, "t1").solo, neben.tracks[1] === solo.tracks[1]]).toEqual([true, true])
    const allein = heardProposal(solo, vorschlag(), true)
    expect(allein.tracks.map((t) => [t.mute, t.solo, t.kind === "midi" ? t.parts.length : 0])).toEqual([[false, true, 1], [true, false, 0], [true, false, 0]])
    expect(klang(allein, "t1", 0)[0][0]).toBe(1920)
  })
  it("in einer stummen Gruppe wacht nur seine Spur auf", () => {
    const s = { ...lied({ group: "g" } as Partial<MidiTrack>), groups: [{ id: "g", mute: true, solo: false }] } as unknown as Song
    for (const allein of [false, true]) {
      const h = heardProposal(s, vorschlag(), allein)
      expect([spur(h, "t1").group, h.groups![0].mute]).toEqual([undefined, true])
    }
  })
})
