// Tasten der Pianorolle ohne Browser: Pfeile, Zwischenablage, Verdoppeln, Kleben, Teilen.
import { beforeEach, describe, expect, it, vi } from "vitest"

const user = vi.hoisted(() => ({ username: "a" }))
vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: user.username, token: "" }) } }))

import type { MidiTrack, Note, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { useStudio } from "../store"
import { saveVelocity } from "./lanes/laneActions"
import { addNote, deleteNotes } from "./noteActions"
import { chooseNext, copyNotes, cutNotes, doubleNotes, glueChosen, nudge, pasteNotes, splitChosen, stretch } from "./noteKeyActions"
import { chooseNotes, chosenNotes } from "./noteSelection"
import { PianoController } from "./pianoController"
import { buildRoll } from "./roll"

const BAR = 1920
const A: Note = [0, 480, 60, 40], B: Note = [960, 480, 64, 90, { p: 0.5 }]
const lied = (notes: Note[]) => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: { name: "M", kind: "notes", length: BAR, grid: { steps: 16, swing: 0 }, notes, events: [] } },
  tracks: [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
    parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: BAR, offset: 0, mute: false }] }],
}) as unknown as Song

const s = () => useStudio.getState()
const noten = () => s().song!.patterns.p.notes
const schritte = () => s().past.map((x) => x.label)
const hinweis = () => useEditNotice.getState().hint
let c: PianoController
let strich = 0
const zeige = () => {
  const track = s().song!.tracks[0] as MidiTrack
  c.setRoll(buildRoll(s().song!, track, track.parts[0]))
}

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal("cancelAnimationFrame", () => undefined)
  vi.setSystemTime(Date.now() + 60_000)          // eigener Handgriff je Test
  user.username = "a"
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied([A, B]))
  c = new PianoController()
  c.setSnap("beat")
  c.view = { scale: 0.2, scroll: 0, width: 400 }
  c.height = 400
  strich = 0
  c.setPlayer({ playing: false, position: () => strich, seek: () => undefined })
  zeige()
})

describe("Pfeile", () => {
  it("gehalten ein Schritt, nach einer Pause der nächste; Rückgängig bringt die Auswahl zurück", () => {
    chooseNotes("p", [A])
    for (let i = 0; i < 3; i++) nudge(c, 0, 1)
    expect(noten()[0]).toEqual([0, 480, 63, 40])
    vi.advanceTimersByTime(5000)
    nudge(c, 1, 0)
    expect([noten()[0][0], schritte()]).toEqual([480, ["note_move", "note_move"]])
    s().undo(); s().undo()
    expect([noten(), [...chosenNotes()]]).toEqual([[A, B], [A]])
  })
  it("andere Noten sind ein neuer Schritt, auch gleich danach", () => {
    chooseNotes("p", [A]); nudge(c, 0, 1); nudge(c, 0, 1)
    chooseNotes("p", [B]); nudge(c, 0, 1); nudge(c, 0, 1)
    expect(schritte()).toEqual(["note_move", "note_move"])
    s().undo()
    expect([noten()[0][2], noten()[1]]).toEqual([62, B])
  })
  it("Löschen, Ausschneiden, Anschlag und Zeichnen: Rückgängig bringt auch die Auswahl zurück", () => {
    const wahl = () => [...chosenNotes()]
    chooseNotes("p", [A]); deleteNotes(); expect(wahl()).toEqual([])
    s().undo(); expect(wahl()).toEqual([A])
    cutNotes(); s().undo(); expect(wahl()).toEqual([A])
    const lauter: Note = [0, 480, 60, 99]
    saveVelocity("p", { notes: [lauter, B], chosen: new Set([lauter]) })
    expect(wahl()).toEqual([lauter])
    s().undo(); expect(wahl()).toEqual([A])
    s().redo(); expect(wahl()).toEqual([lauter])
    s().undo(); addNote("p", [480, 100, 70, 100]); expect(wahl()).toEqual([[480, 100, 70, 100]])
    s().undo(); expect(wahl()).toEqual([A])
  })
  it("am Ende hält die Gruppe auf dem Raster an, Länge ändert nur das Ende", () => {
    chooseNotes("p", [A, B])
    for (let i = 0; i < 4; i++) nudge(c, 1, 0)
    expect(noten().map((n) => n[0])).toEqual([480, 1440])
    stretch(c, 1)
    expect(noten().map((n) => n[1])).toEqual([960, 960])
    for (let i = 0; i < 5; i++) stretch(c, -1)
    expect(noten().map((n) => n[1])).toEqual([30, 30])
  })
  it("wandert ohne Auswahl von Note zu Note", () => {
    const gewaehlt = () => [...chosenNotes()]
    chooseNext(c, -1); expect(gewaehlt()).toEqual([B])
    chooseNext(c, 1); expect(gewaehlt()).toEqual([B])
    chooseNext(c, -1); expect(gewaehlt()).toEqual([A])
    expect(schritte()).toEqual([])
  })
})

describe("Zwischenablage", () => {
  it("fügt am Abspielstrich ein, auf dem Raster, mit Zusatz; Überstehendes fällt weg", () => {
    chooseNotes("p", [A, B])
    copyNotes()
    strich = 500
    pasteNotes(c)
    expect(noten().slice(2)).toEqual([[480, 480, 60, 40], [1440, 480, 64, 90, { p: 0.5 }]])
    zeige()
    strich = 1500
    pasteNotes(c)
    expect(noten().slice(4)).toEqual([[1440, 480, 60, 40]])
  })
  it("schneidet aus; ein anderer Nutzer findet nichts vor; ohne Strich im Block ein Hinweis", () => {
    chooseNotes("p", [B])
    cutNotes()
    zeige()
    expect([noten(), schritte()]).toEqual([[A], ["note_cut"]])
    strich = 99999
    pasteNotes(c)
    expect(hinweis()).toBe("notes_place")
    user.username = "b"
    strich = 0
    pasteNotes(c)
    expect([hinweis(), noten()]).toEqual(["notes_clip", [A]])
  })
  it("Verdoppeln setzt dahinter fort, auf vorhandene Töne legt nichts noch einen", () => {
    chooseNotes("p", [A])
    doubleNotes(c)
    expect([noten()[2], [...chosenNotes()]]).toEqual([[480, 480, 60, 40], [noten()[2]]])
    zeige()
    chooseNotes("p", [A])
    doubleNotes(c)
    expect([noten().length, hinweis()]).toEqual([3, "notes_same"])
  })
})

it("Teilen am Abspielstrich und Kleben, ohne Wirkung ein Hinweis", () => {
  chooseNotes("p", [A, B])
  strich = 100
  splitChosen(c)
  expect(noten().map((n) => [n[0], n[1]])).toEqual([[0, 100], [100, 380], [960, 480]])
  zeige()
  glueChosen(c)
  expect(noten().map((n) => [n[0], n[1]])).toEqual([[0, 480], [960, 480]])
  glueChosen(c)
  expect(hinweis()).toBe("notes_same")
})
