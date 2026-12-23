// Kern der Pianorolle ohne Browser: Inhalt, Auswahl und Zeichnen mit der Maus.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import type { MidiTrack, Note, Song } from "../../types"
import { useStudio } from "../store"
import { barStretches } from "../timeline/grid"
import { chooseAllNotes, deleteNotes } from "./noteActions"
import { chosenNotes } from "./noteSelection"
import { PianoController } from "./pianoController"
import { barsFrom, buildRoll, chosenPart, drawnNote, notesBetween, pitchName } from "./roll"

const BAR = 1920
const lied = (id = "s1") => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: { name: "M", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, notes: [[960, 480, 64, 90], [0, 480, 60, 40]], events: [] } },
  tracks: [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
    parts: [0, BAR].map((tick_start, i) => ({ id: `b${i + 1}`, pattern_id: "p", tick_start, length: BAR, offset: 0, mute: false })) }],
}) as unknown as Song

const s = () => useStudio.getState()
const noten = () => s().song!.patterns.p.notes
const wahl = () => [...chosenNotes()].map((n) => n[2]).sort()
const frei = { ctrl: false, shift: false, alt: false }
let c: PianoController
const zeige = () => {
  const track = s().song!.tracks[0] as MidiTrack
  c.roll = buildRoll(s().song!, track, track.parts[0])
}
/** Mitte der Taste */
const y = (pitch: number) => (127 - pitch + 0.5) * c.row - c.top
const ziehen = (von: [number, number], nach: [number, number], taste = {}) => {
  c.tool.down(von[0], y(von[1]), { ...frei, ...taste })
  c.tool.move(nach[0], y(nach[1]), { ...frei, ...taste })
}

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied())
  c = new PianoController()
  c.setSnap("beat")
  c.view = { scale: 0.1, scroll: 0, width: 400 }
  c.height = 400
  c.top = 700
  zeige()
})

describe("Inhalt", () => {
  it("Block, Geister-Kopien, Tonnamen und Noten im Ausschnitt", () => {
    expect(chosenPart(s().song, new Set(["b2"]))?.part.id).toBe("b2")
    expect(chosenPart(s().song, new Set(["fehlt"]))).toBeNull()
    expect([c.roll!.others, pitchName(60), pitchName(61)]).toEqual([1, "C4", "C#4"])
    expect(notesBetween(c.roll!.pattern, 400, 970).map((n) => n[2])).toEqual([60, 64])
    expect(notesBetween(c.roll!.pattern, 480, 960)).toEqual([])
  })
  it("Takte zählen wie im Song, auch wenn der Block versetzt beginnt", () => {
    const bars = barStretches([{ tick: 0, num: 4, den: 4 }])
    expect(barsFrom(bars, 3 * BAR)[0]).toMatchObject({ start: -3 * BAR, bar: 1 })
    expect(barsFrom(bars, -100)[0]).toMatchObject({ start: 100 - BAR, bar: 0 })
  })
  it("ein Strich endet an der Nachbarnote und beginnt nie hinter dem Pattern", () => {
    const { pattern } = c.roll!
    expect(drawnNote(pattern, 64, { at: 500, from: 480, to: 1920 })).toEqual([480, 480, 64, 100])
    expect(drawnNote(pattern, 60, { at: 100, from: 0, to: 480 })).toBeNull()
    expect(drawnNote(pattern, 70, { at: BAR, from: BAR, to: BAR + 480 })).toBeNull()
  })
})

describe("Ganzer Block", () => {
  const sichtbar = () => {
    c.height = 150
    c.fit()
    return [60, 64, 82].map((pitch) => y(pitch) > 0 && y(pitch) < c.height)
  }
  it("zeigt auch weit auseinanderliegende Noten, wird aber nie größer als normal", () => {
    expect(sichtbar()).toEqual([true, true, false])
    expect(c.row).toBe(13)
    s().change("x", (song) => ({ ...song, patterns: { p: { ...song.patterns.p, notes: [...song.patterns.p.notes, [0, 10, 82, 90]] } } }))
    zeige()
    expect(sichtbar()).toEqual([true, true, true])
    expect(c.row).toBeLessThan(13)
  })
})

describe("Maus", () => {
  it("Klick, Strg, Rahmen, alles, Abbruch; nichts davon steht im Verlauf", () => {
    c.tool.down(20, y(60), frei); c.tool.up()
    expect(wahl()).toEqual([60])
    c.tool.down(110, y(64), { ...frei, ctrl: true }); c.tool.up()
    expect(wahl()).toEqual([60, 64])
    ziehen([170, 66], [90, 62]); c.tool.up()
    expect(wahl()).toEqual([64])
    ziehen([170, 66], [5, 58])
    expect(wahl()).toEqual([60, 64])
    c.tool.cancel()
    expect(wahl()).toEqual([64])
    chooseAllNotes("p")
    expect([wahl(), s().past.length]).toEqual([[60, 64], 0])
  })
  it("Stift und Doppelklick zeichnen, Löschen entfernt: je ein Schritt", () => {
    const alt = noten()[0]
    c.setPen(true)
    ziehen([60, 67], [100, 70])
    expect([c.tool.draft, noten().length]).toEqual([[480, 960, 67, 100], 2])
    c.tool.up(); zeige()
    expect([noten()[2], wahl(), noten()[0] === alt]).toEqual([[480, 960, 67, 100] as Note, [67], true])
    c.setPen(false)
    c.tool.double(150, y(72)); zeige()
    expect(noten()[3]).toEqual([1440, 480, 72, 100])
    deleteNotes()
    expect([noten().length, wahl(), s().past.map((x) => x.label)]).toEqual([3, [], ["note_add", "note_add", "note_delete"]])
  })
  it("Rückgängig und Songwechsel lassen keine alte Auswahl stehen", async () => {
    c.tool.double(150, y(72))
    expect(wahl()).toEqual([72])
    s().undo()
    expect(wahl()).toEqual([])
    chooseAllNotes("p")
    useStudio.setState({ status: "saved" })
    await s().adopt("p1", lied("s2"))
    expect(wahl()).toEqual([])
  })
})
