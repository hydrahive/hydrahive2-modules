// Pattern-Plätze ohne Browser: Befehle, was der Editor zeigt, und Verlauf.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { partsInfo } from "../../edit/inspect"
import type { MidiTrack, Note, Part, Pattern, Song } from "../../types"
import { useEditNotice } from "../blockActions"
import { noteCount } from "../facts"
import { buildRoll } from "../piano/roll"
import { shownPart } from "../piano/useRoll"
import { seek } from "../player"
import { select, selected } from "../selection"
import { firstSpot, pickTrack, slotPart, useSlotView } from "../slotView"
import { useStudio } from "../store"
import { useTrackChoice } from "../trackChoice"
import { buildScene, sameScene } from "../timeline/scene"
import { cleanChain, copySlotOf, emptySlot, fillSlotOf, keepOnSlot, openSlot, placeChain, varySlotOf } from "./slotActions"

const BAR = 1920
const NOTES: Note[] = [[0, 120, 36, 100], [480, 120, 38, 100], [960, 120, 36, 100], [1440, 120, 38, 100], [240, 60, 42, 80]]
const lied = () => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: { name: "Beat", kind: "drums", length: BAR, grid: { steps: 16, swing: 0 }, notes: NOTES, events: [] } as Pattern },
  tracks: [{ id: "a", kind: "midi", name: "A", color: null, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0,
    instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" },
    parts: [{ id: "b1", pattern_id: "p", tick_start: 0, length: BAR * 8, offset: 0, mute: false }] }],
}) as unknown as Song
const song = () => useStudio.getState().song!
const track = () => song().tracks[0] as MidiTrack
const roll = () => {
  const found = slotPart(song(), useSlotView.getState().spot) ?? { track: track(), part: track().parts[0] as Part, loose: false }
  return buildRoll(song(), found.track, found.part, found.loose)
}
const steps = () => useStudio.getState().past.length

beforeEach(async () => {
  vi.useFakeTimers()
  useSlotView.setState({ spot: null })
  useStudio.setState({ status: "saved", song: null })
  await useStudio.getState().adopt("p1", lied())
})

describe("Pattern-Plätze", () => {
  it("Merken verbindet Block und Platz, der Editor zeigt weiter den Block", () => {
    keepOnSlot(roll())
    expect([track().slots, roll().slot, roll().loose, steps()]).toEqual([{ A: "p" }, "A", false, 1])
    expect(partsInfo(song(), new Set(["b1"]))).toMatchObject({ ghosts: 1, sharing: 1, slot: "A" })
  })
  it("Kopie, Variante und Füller kommen auf den nächsten freien Platz und stehen dann im Editor", () => {
    keepOnSlot(roll())
    copySlotOf(roll())
    expect([roll().slot, roll().loose, roll().pattern.notes]).toEqual(["B", true, NOTES])
    varySlotOf(roll())
    fillSlotOf(roll())
    expect([Object.keys(track().slots!).join(""), roll().slot, steps()]).toEqual(["ABCD", "D", 4])
    expect([song().patterns.p.notes, track().parts.length]).toEqual([NOTES, 1])
    expect(new Set(Object.values(track().slots!)).size).toBe(4)
  })
  it("ein leerer Platz bekommt ein leeres Pattern, ein belegter wird nur gezeigt", () => {
    openSlot(track(), "C")
    expect([roll().slot, roll().pattern.notes, roll().pattern.length, steps()]).toEqual(["C", [], BAR, 1])
    keepOnSlot(buildRoll(song(), track(), track().parts[0]))
    openSlot(track(), "A")
    expect([roll().slot, roll().loose, roll().part.id, steps()]).toEqual(["A", false, "b1", 2])
  })
  it("sind alle belegt, ändert sich nichts", () => {
    for (const slot of ["A", "B", "C", "D", "E", "F", "G", "H"] as const) openSlot(track(), slot)
    const before = song()
    copySlotOf(roll())
    keepOnSlot(buildRoll(song(), track(), track().parts[0]))
    expect(song()).toBe(before)
  })
  it("Leeren löscht ein Pattern ohne Block, Rückgängig holt es samt Platz zurück", () => {
    openSlot(track(), "B")
    const id = track().slots!.B!
    emptySlot("a", "B")
    expect([song().patterns[id], track().slots, roll().part.id]).toEqual([undefined, undefined, "b1"])
    useStudio.getState().undo()
    expect([track().slots, roll().slot]).toEqual([{ B: id }, "B"])
  })
  it("eine Folge beginnt am Takt des Abspielstrichs und wird ausgewählt", () => {
    keepOnSlot(roll())
    copySlotOf(roll())
    seek(BAR * 2 + 700)
    placeChain("a", "a a-b")
    const added = track().parts.filter((p) => selected().has(p.id)).sort((a, b) => a.tick_start - b.tick_start)
    expect(added.map((p) => [p.tick_start / BAR, p.pattern_id === "p"])).toEqual([[2, true], [3, true], [4, false]])
    expect([steps(), useSlotView.getState().spot]).toEqual([3, null])
  })
  it("ein falscher Buchstabe ändert nichts und sagt es", () => {
    const before = song()
    placeChain("a", "AX")
    expect([song() === before, useEditNotice.getState().error]).toMatchObject([true, { code: "slot_empty", limit: "A" }])
    expect(cleanChain(" a, b-B ")).toBe("ABB")
  })
  it("ein ausgewählter Block löst den Platz im Editor ab, ein anderer Song auch", () => {
    openSlot(track(), "A")
    expect(slotPart({ ...song(), id: "s2" }, useSlotView.getState().spot)).toBeNull()
    select(["b1"])
    expect(useSlotView.getState().spot).toBeNull()
  })
  it("ohne Block bleiben die Plätze erreichbar, ihre Noten zählen zur Spur", () => {
    keepOnSlot(roll())
    const bare = { ...song(), tracks: [{ ...track(), parts: [] }] } as Song
    expect(firstSpot(bare, "a")).toEqual({ songId: "s1", trackId: "a", slot: "A" })
    expect([slotPart(bare, firstSpot(bare, "a"))?.loose, noteCount(bare.patterns, bare.tracks[0] as MidiTrack), firstSpot(bare, "x")]).toEqual([true, 5, null])
  })
})

describe("Spur ohne Block", () => {
  const zwei = () => {
    const a = lied().tracks[0] as MidiTrack
    const muster = lied().patterns.p
    return { ...lied(), id: "s3", patterns: { p: muster, q: { ...muster, name: "Q" }, r: { ...muster, name: "R" } }, tracks: [a, { ...a, id: "b", name: "B", parts: [], slots: { B: "q", D: "r" } }] } as unknown as Song
  }
  const zeigt = (last: string | null = "b1") => {
    const f = shownPart(song(), selected(), useSlotView.getState().spot, last, useTrackChoice.getState().id)
    return f && [f.track.id, f.part.pattern_id]
  }
  beforeEach(async () => { await useStudio.getState().adopt("p1", zwei()) })
  it("wer sie wählt, sieht ihre Patterns, auch wenn vorher ein Block oder Platz einer anderen Spur im Editor stand", () => {
    select(["b1"])
    expect(zeigt()).toEqual(["a", "p"])
    pickTrack("b")
    expect([zeigt(), [...selected()]]).toEqual([["b", "q"], []])
    openSlot(song().tracks[1] as MidiTrack, "D")
    expect(zeigt()).toEqual(["b", "r"])
    openSlot(song().tracks[0] as MidiTrack, "A")
    expect(zeigt()![0]).toBe("a")
    pickTrack("b")
    expect(zeigt()).toEqual(["b", "q"])
  })
  it("danach führt derselbe Block und auch die andere Spur zurück", () => {
    select(["b1"]); pickTrack("b"); select(["b1"])
    expect(zeigt()).toEqual(["a", "p"])
    pickTrack("b"); pickTrack("a")
    expect(zeigt()).toEqual(["a", "p"])
  })
  it("eine Spur mit Blöcken lässt die Auswahl stehen", () => {
    select(["b1"]); pickTrack("a")
    expect([...selected()]).toEqual(["b1"])
  })
})

it("dieselbe Folge noch einmal ändert nichts, auch wenn unbenutzte Patterns im Song liegen", () => {
  keepOnSlot(roll())
  seek(0)
  placeChain("a", "AA")
  useStudio.setState({ song: { ...song(), patterns: { ...song().patterns, frei: { ...song().patterns.p } } } })
  select([])
  const vorher = [song(), steps()]
  placeChain("a", "AA")
  expect([song() === vorher[0], steps(), selected().size]).toEqual([true, vorher[1], 0])
})

describe("Zeitachse", () => {
  it("Blöcke zeigen den Buchstaben ihres Platzes, und das Merken zeichnet neu", () => {
    const before = song()
    const names = () => buildScene(song()).lanes[0].blocks.map((b) => b.name)
    expect(names()).toEqual(["Beat"])
    keepOnSlot(roll())
    expect([names(), sameScene(before, song())]).toEqual([["A · Beat"], false])
  })
})
