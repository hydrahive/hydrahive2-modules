// Noten auf dem Blatt setzen, ziehen und in der Länge ändern, ohne Browser.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
// Beim Verschieben erklingt der neue Ton, hier gibt es kein Audio.
vi.mock("../player", async (original) => ({ ...(await original<object>()), audition: async () => undefined }))

import { seededRandom } from "../../core/random"
import { shownNotes, songToScore } from "../../score/songScore"
import type { MidiTrack, Note, Pattern, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { chooseNotes, chosenNotes, clearNotes } from "../piano/noteSelection"
import { useStudio } from "../store"
import { moveOnSheet } from "./sheetMoves"
import { snapTick } from "./sheetPoints"
import { collides, fitTicks, roomFor, visibleRanges } from "./sheetRange"
import { chosenOn, push } from "./sheetEdits"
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
  const part = (offset: number, length: number) => ({ ...track().parts[0], offset, length }), pattern = () => s().song!.patterns.p
  it("ein Block zeigt sein Pattern ganz, zum Teil oder über das Ende hinweg", () => {
    const teile = [[0, 3840], [0, 960], [960, 960], [480, 960], [1440, 960], [1440, 2400], [1440, 5000]].map(([o, l]) => visibleRanges(part(o, l), pattern()))
    expect(teile).toEqual([[[0, 1920]], [[0, 960]], [[960, 1920]], [[480, 1440]], [[1440, 1920], [0, 480]], [[0, 1920]], [[0, 1920]]])
  })
  it("rechte Hälfte eines geteilten Blocks: Die Note bleibt darin, in ganzen Rasterschritten", () => {
    const note: Note = [1200, 240, 60, 90], room = roomFor([part(960, 960)], pattern(), new Set([note])); expect(room).toEqual([-240, 719])
    expect([-480, -240, 480, 960].map((t) => fitTicks(t, 240, room))).toEqual([-240, -240, 480, 480])
    expect(roomFor([part(1440, 960)], pattern(), new Set([[1500, 1, 60, 90], [100, 1, 60, 90]] as Note[]))).toEqual([-60, 379])
  })
  it("Alt mit Pfeil schiebt keine Note aus dem sichtbaren Teil", async () => {
    const note: Note = [960, 240, 60, 90]; await open(song({}, { offset: 960, length: 960 }, { notes: [note] })); chooseNotes("p", notes())
    const go = (time: 1 | -1) => push(chosenOn(score())!, { time }, score().tonality, null)
    expect([go(-1), notes()[0][0], go(1), notes()[0][0]]).toEqual([false, 960, true, 1080])
  })
  it("transponiert bleibt der Ton spielbar, mit der Maus und mit Tasten", async () => {
    const hoch: Note = [0, 240, 110, 90]; await open(song({ transpose: 12 }, {}, { notes: [hoch] })); chooseNotes("p", notes())
    const { notes: moved } = moveOnSheet(s().song!.patterns.p, chosenNotes(), { ticks: 0, steps: 9, chromatic: true }, track(), { fifths: 0, minor: false }); expect(moved[0][2]).toBe(115)
    expect([push(chosenOn(score())!, { semitones: 12 }, score().tonality, null), notes()[0][2]]).toEqual([false, 110])
  })
  it("Pfeile springen über denselben Ton hinweg, statt zwei Noten aufeinanderzulegen", async () => {
    const c: Note = [0, 480, 60, 90], e: Note = [0, 480, 64, 90], spaeter: Note = [120, 100, 60, 90], go = (way: Parameters<typeof push>[1]) => { chooseNotes("p", [notes()[0]]); return push(chosenOn(score())!, way, { fifths: 2, minor: false }, null) }
    await open(song({}, {}, { notes: [c, e, spaeter] }))
    expect([go({ steps: 1 }), go({ steps: 1 }), notes()[0][2]]).toEqual([true, true, 65]); expect(notes()[1]).toEqual(e)
    await open(song({}, {}, { notes: [c, e, spaeter] })); expect([go({ time: 1 }), notes()[0][0], s().past.length]).toEqual([true, 240, 1])
    await open(song({}, {}, { notes: [[0, 480, 120, 90]] })); expect([go({ semitones: 12 }), notes()[0][2]]).toEqual([false, 120])
    await open(song({}, { length: 240 }, { notes: [c, spaeter] })); expect([go({ time: 1 }), notes()]).toEqual([false, [c, spaeter]])
  })
  it("Akkorde wandern gemeinsam, auch über die Stelle des anderen", async () => {
    await open(song({}, {}, { notes: [[0, 480, 60, 90], [0, 480, 62, 90]] })); chooseNotes("p", notes()); expect([push(chosenOn(score())!, { semitones: 2 }, score().tonality, null), notes().map((n) => n[2])]).toEqual([true, [62, 64]])
  })
  it("derselbe Ton am Ziel: Es würde ein Kopf für zwei", () => {
    const [a, b] = notes(), auf = (tick: number, pitch: number) => collides(s().song!.patterns.p, new Map([[a, [tick, 460, pitch, 90] as Note]]), 120)
    expect([auf(967, 64), auf(967, 62), auf(720, 64), auf(7, 60)]).toEqual([true, false, false, false]); expect(b).toEqual(B)
  })
  it("Zufall: Was sichtbar war, bleibt nach jedem Zug sichtbar", async () => {
    const r = seededRandom(7)
    for (let n = 0; n < 150; n++) {
      const offset = Math.floor(r() * 16) * 120, length = 240 + Math.floor(r() * 20) * 120, liste = Array.from({ length: 6 }, (): Note => [Math.floor(r() * 1920), 100, 50 + Math.floor(r() * 20), 90])
      await open(song({}, { offset, length }, { notes: liste })); const now = (chooseNotes("p", notes()), chosenOn(score()))
      if (!now) continue
      const ticks = fitTicks((Math.floor(r() * 30) - 15) * 120, 120, roomFor(now.parts, now.pattern, now.notes)), edit = moveOnSheet(now.pattern, now.notes, { ticks, steps: Math.floor(r() * 9) - 4, chromatic: r() < 0.5 }, track(), score().tonality)
      expect(shownNotes({ ...s().song!, patterns: { p: { ...now.pattern, notes: [...edit.notes] } } }, score(), "p", edit.chosen).size, `${offset} ${length} ${ticks}`).toBe(now.notes.size)
    }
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

it("Die gewählte Spur steht zum Schreiben auch leer in der Partitur", async () => {
  await open(song()); const leer = { ...track(), id: "leer", parts: [] }, two = { ...s().song!, tracks: [track(), leer] } as Song
  expect([songToScore(two, { trackId: null, grid: null })!.trackIds, songToScore(two, { trackId: null, grid: null, also: "leer" })!.trackIds]).toEqual([["a"], ["a", "leer"]])
})
