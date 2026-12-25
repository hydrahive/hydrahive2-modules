// Noten auf dem Blatt auswählen und verschieben, ohne Browser.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
const audition = vi.hoisted(() => vi.fn(async () => undefined))
vi.mock("../player", async (original) => ({ ...(await original<object>()), audition }))

import type { NoteSet } from "../../edit/noteList"
import { songToScore } from "../../score/songScore"
import type { MidiTrack, Note, Song } from "../../types"
import { deleteNotes, erase } from "../piano/noteActions"
import { chooseNotes, clearNotes, useNoteSelection } from "../piano/noteSelection"
import { usePlayer } from "../player"
import { selected } from "../selection"
import { useStudio } from "../store"
import { useTrackChoice } from "../trackChoice"
import { PageHeads } from "./pageHeads"
import { barOf, chosenOn, patternScale, pickHead, push, roundOf, timesUsed, type Push } from "./sheetEdits"

const A: Note = [7, 460, 60, 90], B: Note = [960, 480, 64, 90, { p: 1 }], KICK: Note = [0, 100, 36, 90]
const track = (id: string, pattern_id: string, more: object, drums = false) => ({
  id, kind: "midi", name: id, color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program: 0, drums, drum_map: "gm" },
  parts: [{ id: `${id}1`, pattern_id, tick_start: 0, length: 3840, offset: 0, mute: false }], ...more,
})
const pattern = (notes: Note[]) => ({ name: "", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes, events: [] })
const song = {
  id: "s1", title: "T", version: 1, key: "D", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], score: { texts: [] },
  patterns: { p: pattern([A, B]), d: pattern([KICK]) }, tracks: [track("a", "p", { transpose: 2 }), track("d", "d", {}, true)],
} as unknown as Song
const s = () => useStudio.getState(), notes = (id = "p") => s().song!.patterns[id].notes, chosen = () => [...useNoteSelection.getState().chosen]
const score = () => songToScore(s().song!, { trackId: null, grid: "1/8" })!
const on = (...trackIds: string[]) => ({ trackIds, bars: score().bars, grid: "1/8" as const })
const heads = () => [...score().heads(0, 2).values()]
const go = (way: Push, grid: "1/8" | null = "1/8") => push(chosenOn(on("a", "d"))!, way, score().tonality, grid)

beforeEach(async () => {
  vi.useFakeTimers(); vi.setSystemTime(Date.now() + 60_000)
  useStudio.setState({ status: "saved", song: null }); await s().adopt("p1", structuredClone(song)); clearNotes()
})

describe("Auswahl auf dem Blatt", () => {
  it("wählt Note, Block und Spur; ergänzt und nimmt weg, ein anderes Pattern beginnt neu", () => {
    const [a, b] = heads(), kick = heads().find((h) => h.drum)!
    pickHead(a, false); expect([chosen(), [...selected()], useTrackChoice.getState().id]).toEqual([[notes()[0]], ["a1"], "a"])
    pickHead(b, true); expect(chosen()).toEqual(notes()); pickHead(a, true); expect(chosen()).toEqual([notes()[1]])
    pickHead(kick, true); expect([chosen(), [...selected()], s().past.length]).toEqual([[notes("d")[0]], ["d1"], 0])
  })
  it("was auf dem Blatt nicht vorkommt, ist von hier aus nicht zu ändern", () => { chooseNotes("p", notes()); expect(chosenOn(on("d"))).toBeNull(); expect(barOf(chosenOn(on("a"))!)).toBe(1) })
  it("nennt den Takt des angeklickten Durchlaufs", () => {
    const { bars } = score(), again = heads().filter((h) => h.trackId === "a" && !h.tieIn)
    expect(again.map((h) => { pickHead(h, false); return barOf(chosenOn(on("a"))!, roundOf(h, s().song!.patterns, bars[h.bar].start + h.at)) })).toEqual(again.map((h) => h.bar + 1))
    expect(new Set(again.map((h) => h.bar))).toEqual(new Set([0, 1]))
  })
  it("zählt Blöcke und Wiederholungen", () => { expect([timesUsed(s().song!, "p"), timesUsed(s().song!, "weg")]).toEqual([2, 0]) })
})

describe("Verschieben", () => {
  it("Leiterstufe der angezeigten Tonart trotz transponierter Spur, die gespielte Ungenauigkeit bleibt", () => {
    // Auf dem Blatt steht d, in D-Dur ist die nächste Stufe e: im Pattern von 60 nach 62.
    pickHead(heads()[0], false); go({ steps: 1 }); expect(notes()[0]).toEqual([7, 460, 62, 90]); go({ steps: 1 }); expect(notes()[0][2]).toBe(64)
    expect([score().tonality.fifths, patternScale({ fifths: 2, minor: false }, 2), patternScale({ fifths: 0, minor: true }, 0)]).toEqual([2, { root: 0, kind: "major" }, { root: 9, kind: "minor" }])
  })
  it("gehaltene Taste ist ein Schritt, nach einer anderen Auswahl ein neuer", () => {
    pickHead(heads()[0], false); for (let i = 0; i < 4; i++) go({ semitones: 1 }); expect([notes()[0][2], s().past.length]).toEqual([64, 1])
    pickHead(heads()[1], false); go({ semitones: -12 }); expect(s().past.length).toBe(2); s().undo(); s().undo(); expect(notes()).toEqual([A, B])
  })
  it("Zeit im Raster des Glättens, sonst Sechzehntel, am Rand ganz oder gar nicht", () => {
    pickHead(heads()[0], false); expect(go({ time: -1 })).toBe(false); expect(go({ time: 1 })).toBe(true); expect(notes()[0][0]).toBe(247); go({ time: 1 }, null); expect(notes()[0][0]).toBe(367)
    pickHead(heads().find((h) => h.sources[0]?.note === notes()[1])!, false); for (let i = 0; i < 9; i++) go({ time: 1 }); expect(notes()[1]).toEqual([1680, 480, 64, 90, { p: 1 }])
  })
  it("der neue Ton erklingt, nicht beim Verschieben in der Zeit und nicht im Lauf", () => {
    pickHead(heads()[0], false); audition.mockClear(); go({ semitones: 1 }); expect(audition.mock.calls).toEqual([["a", 61, 90]]); go({ time: 1 }); expect(audition).toHaveBeenCalledTimes(1)
    usePlayer.setState({ state: "playing" }); go({ semitones: 1 }); usePlayer.setState({ state: "stopped" }); expect([audition.mock.calls.length, notes()[0][2]]).toEqual([1, 62])
  })
  it("Schlagzeug geht in Halbtönen", () => { pickHead(heads().find((h) => h.drum)!, false); go({ steps: 1 }); expect(notes("d")[0][2]).toBe(37) })
  it("Löschen trifft nur die Noten, der Block bleibt", () => { pickHead(heads()[0], false); deleteNotes(); expect([notes(), (s().song!.tracks[0] as MidiTrack).parts.length]).toEqual([[B], 1]) })
})

describe("Köpfe eines Blatts", () => {
  it("färbt alle Köpfe einer Note, auch die Wiederholung, und findet nach neuen Noten-Objekten die richtigen", () => {
    const marks = new Map<string, boolean>(), now = score(), ids = [...now.heads(0, 2).keys()]
    const paper = ids.map((id, i) => ({ id, x: i * 50, y: 20, el: { setAttribute: () => marks.set(id, true), removeAttribute: () => marks.delete(id) } as unknown as Element }))
    const page = new PageHeads(paper, { from: 0, to: 2 }, now), lit = (set: NoteSet) => { page.paint(set); return marks.size }
    expect([lit(new Set([notes()[0]])), lit(new Set(notes())), lit(new Set())]).toEqual([2, 4, 0])
    expect(page.at(3, 22, 1)?.sources[0].note).toBe(notes()[0]); expect(page.at(25, 20, 1)).toBeNull()
    const old = notes()[0]; s().change("x", (x) => ({ ...x, patterns: structuredClone(x.patterns) })); page.renew(score())
    expect([lit(new Set([old])), lit(new Set([notes()[0]])), page.at(0, 20, 1)?.sources[0].note === notes()[0]]).toEqual([0, 2, true])
  })
})

describe("Unsichtbares bleibt unberührt", () => {
  const HIDDEN: Note = [480, 240, 62, 90, { p: 0 }]
  beforeEach(async () => { await s().adopt("p1", { ...structuredClone(song), id: "s2", patterns: { ...structuredClone(song.patterns), p: pattern([A, B, HIDDEN]) } } as Song) })
  it("Löschen und Verschieben treffen nur Noten, die auf dem Blatt stehen", () => {
    chooseNotes("p", notes()); expect(chosen().length).toBe(3); go({ semitones: 1 }); expect(notes().map((n) => n[2])).toEqual([61, 65, 62])
    chooseNotes("p", notes()); const now = chosenOn(on("a", "d"))!; expect(now.notes.size).toBe(2); erase("p", now.notes); expect([notes(), s().past.length]).toEqual([[HIDDEN], 2])
  })
  it("ist nur Unsichtbares ausgewählt, gibt es nichts zu tun", () => { chooseNotes("p", [notes()[2]]); expect(chosenOn(on("a", "d"))).toBeNull() })
})
