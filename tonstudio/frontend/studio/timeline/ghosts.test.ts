// Vorschläge blass auf der Zeitachse: Zeilen, Töne, Treffer. Das Zeichnen selbst prüft der Browserlauf.
import { describe, expect, it } from "vitest"
import type { Proposal, ProposalSummary } from "../../edit/proposals"
import type { MidiTrack, Note, Part, Song } from "../../types"
import { TimelineController } from "./controller"
import { buildGhosts, ghostAt, NO_GHOSTS } from "./ghosts"
import { ROW_PITCH } from "./layout"
import { buildScene } from "./scene"

const BAR = 1920
const teil = (id: string, tick_start: number): Part => ({ id, pattern_id: "p", tick_start, length: BAR, offset: 0, mute: false })
const spur = (id: string, o: Partial<MidiTrack> = {}) => ({
  id, kind: "midi", name: id, color: null, gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [], ...o,
}) as unknown as MidiTrack
const muster = (notes: Note[]) => ({ name: "M", kind: "notes" as const, length: BAR, grid: { steps: 16, swing: 0 }, notes, events: [] })
const lied = (tracks: MidiTrack[], o: Partial<Song> = {}) => ({
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: { p: muster([[0, 480, 60, 90]]) }, tracks, ...o,
}) as unknown as Song
const voll = (id: string, ziel: string | null, o: Partial<Proposal> = {}): Proposal => ({
  id, state: "open", kind: "bass", title: id, reason: "", tick_start: 0, length: BAR, song_version: 1, updated_at: "", pattern: muster([[0, 480, 40, 90]]),
  target: { track_id: ziel, new_track: ziel ? null : { name: "Neu", program: 0, drums: false }, transpose: 0, velocity_offset: 0 },
  origin: { agent_id: "", agent: "", session_id: "", user: "", created_at: "" }, ...o,
})
const kurz = ({ pattern, ...rest }: Proposal): ProposalSummary => ({ ...rest, notes: pattern.notes.length, pattern_length: pattern.length })
const geister = (song: Song, alle: Proposal[], { folded = new Set<string>(), geladen = true, heard = null as string | null } = {}) =>
  buildGhosts(song, buildScene(song, folded), alle.map(kurz), geladen ? Object.fromEntries(alle.map((p) => [p.id, p])) : {}, heard, (title) => `V ${title}`)

describe("Vorschläge auf der Zeitachse", () => {
  it("liegen auf ihrer Spur, neue Spuren kommen darunter, ohne Spur fehlen sie", () => {
    const g = geister(lied([spur("a"), spur("b")]), [voll("x", "b"), voll("n1", null), voll("weg", "t99"), voll("n2", null, { tick_start: 9 * BAR })], { heard: "x" })
    expect(g.list.map((v) => [v.id, v.row, v.fresh, v.heard])).toEqual([["x", 1, false, true], ["n1", 2, true, false], ["n2", 3, true, false]])
    expect([g.rows, g.end, g.list[0].block.name]).toEqual([2, 10 * BAR, "V x"])
    expect(geister(lied([]), [])).toBe(NO_GHOSTS)
  })
  it("zeigen die Töne wie nach dem Übernehmen und machen der Spur Platz dafür", () => {
    const [{ block, lane }] = geister(lied([spur("a", { transpose: 12, parts: [teil("b1", 0)] })]), [voll("x", "a")]).list
    expect([block.notes?.pattern.notes[0][2], lane.low, lane.high]).toEqual([28, 28, 60])
  })
  it("bleiben ein leerer Rahmen, solange die Noten laden oder wenn sie nicht mehr passen", () => {
    expect(geister(lied([spur("a")]), [voll("x", "a")], { geladen: false }).list[0].block.notes).toBeUndefined()
    expect(geister(lied([spur("a", { transpose: 48 })]), [voll("x", "a")]).list[0].block.notes).toBeUndefined()
  })
  it("in einer eingeklappten Gruppe stehen sie als Streifen in deren Zeile", () => {
    const song = lied([spur("a"), spur("b", { group: "g" }), spur("c", { group: "g" })], { groups: [{ id: "g", name: "G", color: null, mute: false, solo: false }] } as unknown as Partial<Song>)
    const zu = geister(song, [voll("x", "c")], { folded: new Set(["g"]) }).list[0]
    const auf = geister(song, [voll("x", "c")]).list[0]
    expect([zu.row, zu.slim, zu.lane.id, auf.row, auf.slim]).toEqual([1, true, "c", 3, false])
  })
  it("Namen übereinander rücken nach unten, auch unter den Namen eines Blocks", () => {
    const song = lied([spur("a", { parts: [teil("b1", 0)] })])
    expect(geister(song, [voll("x", "a"), voll("y", "a"), voll("z", "a", { tick_start: 4 * BAR })]).list.map((v) => v.rank)).toEqual([1, 2, 0])
  })
  it("rechnet die Töne nur neu, wenn sich an der Spur etwas ändert, das sie betrifft", () => {
    const p = voll("x", "a"), noten = (o: Partial<MidiTrack>) => geister(lied([spur("a", o)]), [p]).list[0].block.notes?.pattern
    const erst = noten({ transpose: 12 }); expect([noten({ transpose: 12, name: "Neu" }) === erst, noten({ transpose: 5 })?.notes[0][2]]).toEqual([true, 35])
  })
  it("machen die Zeitachse länger, brechen dabei aber kein Ziehen ab", () => {
    const song = lied([spur("a", { parts: [teil("b1", 0)] })]), z = new TimelineController()
    z.view = { scale: 0.1, scroll: 0, width: 700 }; z.setScene(buildScene(song))
    const nachziehen = () => (z as unknown as { catchUp(): void }).catchUp(), taste = { ctrl: false, shift: false, alt: false }
    z.blocks.down(20, 40, taste); z.blocks.move(60, 40, taste); const ansicht = z.view
    z.setGhosts(geister(song, [voll("x", "a", { tick_start: 20 * BAR })]), () => undefined); nachziehen()
    expect([z.blocks.active, z.scene!.end, z.view === ansicht]).toEqual([true, 4 * BAR, true])
    z.blocks.cancel(); nachziehen(); expect(z.scene!.end).toBe(21 * BAR)
    z.setGhosts(NO_GHOSTS, () => undefined); nachziehen(); expect(z.scene!.end).toBe(4 * BAR)
  })
  it("treffen: der oberste gilt, daneben und in der Lücke zwischen den Zeilen keiner", () => {
    const g = geister(lied([spur("a"), spur("b")]), [voll("x", "b"), voll("y", "b")])
    const view = { scale: 0.1, scroll: 0, width: 1000 }
    expect([ghostAt(g, view, 50, ROW_PITCH + 5), ghostAt(g, view, 50, 5), ghostAt(g, view, 193, ROW_PITCH + 5), ghostAt(g, view, 50, 2 * ROW_PITCH - 1)]).toEqual(["y", null, null, null])
  })
})
