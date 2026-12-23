// Eigene Samples überstehen alles, was Spuren kopiert, einfügt, umbaut oder einfriert.
import { afterEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { placeBeat } from "../beats/placeBeat"
import { runAction } from "../studio/blockActions"
import { keepSame } from "../studio/history"
import { select } from "../studio/selection"
import { isSong } from "../studio/songCheck"
import { useStudio } from "../studio/store"
import { frozenTouched, removeSoundChanges, setSound, toggleFrozen } from "../studio/trackEdits"
import type { MidiTrack, Part, Pattern, Song } from "../types"
import { clipParts, pasteParts } from "./clipboard"
import { duplicateGroup, groupTracks, releaseGroup } from "./groups"
import { setTranspose } from "./inspect"
import { changePad, newPad, setPad } from "./pads"
import { copyParts, deleteParts, glueParts, releaseParts, splitParts } from "./parts"
import { deleteSection, duplicateSection, moveSection } from "./sections"
import { assignSlot, chainSlots, clearSlot } from "./slots"
import { duplicateTrack, moveTrack, renameTrack } from "./tracks"

const T = 1920
const pat = (name: string): Pattern =>
  ({ name, kind: "drums", length: T, grid: { steps: 16, swing: 0 }, notes: [[0, 100, 36, 100], [960, 100, 42, 90]], events: [[0, "program", 8]] })
const block = (id: string, pattern_id: string, tick_start: number): Part => ({ id, pattern_id, tick_start, length: T, offset: 0, mute: false })
const PADS = { 36: { ...newPad("tonstudio/clips/kick.wav"), end_s: 0.5, tune: -2 }, 42: { ...newPad("generated/hat.wav"), choke: 1 } }
const spur = (id: string, extra: Partial<MidiTrack>): MidiTrack => ({
  id, name: id, role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [], ...extra,
})
const lied = (id = "s", ...tracks: MidiTrack[]): Song => ({
  format: "hydrahive.song", format_version: 2, id, version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [],
  sections: [0, 1, 2].map((i) => ({ id: `s${i}`, name: "", kind: "verse", tick_start: i * T, tick_end: (i + 1) * T, lyrics_section: null })),
  patterns: { a: pat("A"), b: pat("B") }, tracks, master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
})
const basis = () => lied("s", spur("t1", { pads: PADS, slots: { A: "a" }, parts: [block("b1", "a", 0), block("b2", "a", T), block("b3", "b", 2 * T)] }), spur("t2", {}))
const leer = (id: string) => ({ ...lied(id), patterns: {} })
const midi = (s: Song, i = 0) => s.tracks[i] as MidiTrack

describe("Spuren kopieren", () => {
  it.each([false, true])("Spur duplizieren (Geister-Kopie: %s) nimmt die Samples mit, danach sind beide unabhängig", (ghost) => {
    const s = basis()
    const n = duplicateTrack(s, "t1", ghost)
    expect(midi(n, 1).pads).toEqual(PADS)
    const lauter = changePad(n, midi(n, 1).id, 36, { gain_db: 6 })
    expect([midi(lauter).pads === PADS, midi(lauter, 1).pads![36]!.gain_db, midi(lauter, 1).pads![42] === PADS[42]]).toEqual([true, 6, true])
    expect("pads" in midi(duplicateTrack(s, "t2", ghost), 2)).toBe(false)
  })
  it("Gruppe bilden, duplizieren und auflösen", () => {
    const g = groupTracks(basis(), ["t1", "t2"], "G")
    const n = duplicateGroup(g, g.groups![0].id)
    expect(n.tracks.map((t) => (t as MidiTrack).pads)).toEqual([PADS, undefined, PADS, undefined])
    expect(midi(releaseGroup(n, g.groups![0].id)).pads).toBe(PADS)
  })
})

describe("Blöcke einfügen", () => {
  const clip = () => clipParts(basis(), ["b1"])!
  it("neue Spur im selben Projekt bekommt die Samples der kopierten", () => {
    expect(midi(pasteParts(leer("s2"), clip(), 0)).pads).toEqual(PADS)
    const ohne = clipParts(lied("s", spur("t1", { parts: [block("b1", "a", 0)] })), ["b1"])!
    expect("pads" in midi(pasteParts(leer("s2"), ohne, 0))).toBe(false)
  })
  it("in einem anderen Projekt nicht, dort gibt es die Dateien nicht", () => {
    const n = pasteParts(leer("s2"), clip(), 0, undefined, false)
    expect("pads" in midi(n)).toBe(false)
    expect(midi(n).parts).toHaveLength(1)
  })
  it("eine vorhandene Spur behält ihre eigenen", () => {
    const eigene = { 36: newPad("eigen.wav") }
    expect(midi(pasteParts(lied("s2", spur("x", { pads: eigene })), clip(), 0)).pads).toBe(eigene)
    expect("pads" in midi(pasteParts(lied("s2", spur("x", {})), clip(), 0))).toBe(false)
    expect(midi(pasteParts(basis(), clip(), 5 * T)).pads).toBe(PADS)
  })
})

describe("Einfügen im Studio", () => {
  afterEach(() => { vi.useRealTimers(); useStudio.setState({ song: null, status: "saved", projectId: "" }) })
  it.each([["p1", PADS], ["p2", undefined]])("aus Projekt p1 in Projekt %s", (projectId, erwartet) => {
    vi.useFakeTimers()
    useStudio.setState({ projectId: "p1", song: basis(), status: "saved" })
    select(["b1"])
    runAction("copy", 0)
    useStudio.setState({ projectId, song: leer("s2"), status: "saved" })
    runAction("paste", 0)
    const { song } = useStudio.getState()
    expect(song!.tracks).toHaveLength(1)
    expect(midi(song!).pads).toEqual(erwartet)
  })
})

it("kein anderer Bearbeitungsschritt fasst die Samples an", () => {
  const s = basis()
  const schritte: Record<string, Song> = {
    abschnittWeg: deleteSection(s, "s0"), abschnittDoppelt: duplicateSection(s, "s1"), abschnittVerschoben: moveSection(s, "s0", 3 * T),
    teilen: splitParts(s, ["b1"], 480), kleben: glueParts(s, ["b1", "b2"]), kopieren: copyParts(s, ["b1"], { ticks: 4 * T }),
    loesen: releaseParts(s, ["b1"]), loeschen: deleteParts(s, ["b1", "b2", "b3"]),
    platz: assignSlot(s, "t1", "B", "b"), platzLeer: clearSlot(s, "t1", "A"), kette: chainSlots(s, "t1", "AA", 5 * T),
    name: renameTrack(s, "t1", "neu"), transponieren: setTranspose(s, "t1", 5), beat: placeBeat(s, "b1", "rock", ""),
    klang: setSound(s, "t1", { soundfont: "builtin", bank: 0, program: 8, drums: true }), wechselWeg: removeSoundChanges(s, "t1"),
    einfrieren: toggleFrozen(s, "t1"), auftauen: toggleFrozen(toggleFrozen(s, "t1"), "t1"),
  }
  for (const [name, n] of Object.entries(schritte)) {
    expect(n, name).not.toBe(s)
    expect(midi(n).pads, name).toBe(PADS)
  }
  expect(midi(moveTrack(s, "t1", 1), 1).pads).toBe(PADS)
})

it("eine eingefrorene Spur lässt keine Änderung an ihren Samples zu", () => {
  const s = toggleFrozen(basis(), "t1")
  expect(frozenTouched(s, changePad(s, "t1", 36, { tune: 1 }))).toBe("t1")
  expect(frozenTouched(s, setPad(s, "t2", 36, newPad("a.wav")))).toBeUndefined()
  expect(frozenTouched(s, renameTrack(s, "t1", "neu"))).toBeUndefined()
})

it("Laden und Speichern: Pads bleiben, ältere Songs bekommen kein Feld", () => {
  const s = basis()
  const geladen: unknown = JSON.parse(JSON.stringify(s))
  expect(isSong(geladen)).toBe(true)
  expect(keepSame(s, geladen as Song)).toBe(s)
  expect(JSON.stringify(midi(s, 1))).not.toContain("pads")
})
