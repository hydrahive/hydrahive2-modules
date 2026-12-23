// Spuren bedienen: Jeder Befehl ist genau ein Schritt im Verlauf, Grenzen melden sich, ohne den Song zu ändern.
import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))

import { LIMITS } from "../edit/limits"
import type { MidiTrack, Song } from "../types"
import { useEditNotice } from "./blockActions"
import { failureText } from "./failure"
import { gapAt, placeFor } from "./reorder"
import { useStudio } from "./store"
import { setSound, setGain } from "./trackEdits"
import { colorTrack, dropTrack, freezeOrThaw, nameTrack, newTrack, runTrack } from "./trackActions"

const muster = { name: "M", kind: "notes", length: 1920, grid: { steps: 16, swing: 0 }, notes: [[0, 240, 60, 90]], events: [] }
const spur = (id: string) => ({
  id, kind: "midi", name: id, color: null, inserts: [], sends: {}, automation: [], instrument: { soundfont: "builtin", drums: false },
  parts: [{ id: `b-${id}`, pattern_id: "p", tick_start: 0, length: 1920, offset: 0, mute: false }],
})
const lied = (...ids: string[]) => ({
  id: "s1", title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: muster }, tracks: ids.map(spur), lyrics: { ref: null }, score: { ref: null },
}) as unknown as Song

const s = () => useStudio.getState()
const namen = () => s().song!.tracks.map((t) => t.name).join(" ")
const schritte = () => s().past.map((x) => x.label)

beforeEach(async () => {
  vi.useFakeTimers()
  useStudio.setState({ status: "saved", song: null })
  await s().adopt("p1", lied("a", "b", "c"))
})

describe("Spuren bedienen", () => {
  it("eine eingefrorene Spur lässt Noten und Klang nicht ändern, Regler, Songablauf und Auftauen schon", () => {
    freezeOrThaw("a")
    const fest = s().song!
    expect((fest.tracks[0] as MidiTrack).frozen).toBe(true)
    s().change("sound", (x) => setSound(x, "a", { soundfont: "builtin", bank: 0, program: 5, drums: false }))
    expect([s().song, useEditNotice.getState().hint, useEditNotice.getState().trackId]).toEqual([fest, "frozen", "a"])
    // Auch über eine Geister-Kopie auf einer anderen Spur
    s().change("move", (x) => ({ ...x, patterns: { p: { ...x.patterns.p, notes: [] } } }))
    expect(s().song).toBe(fest)
    s().change("gain", (x) => setGain(x, "a", -6))
    s().change("section_move", (x) => ({ ...x, tracks: x.tracks.map((t) => ({ ...t, parts: [] }) as unknown as MidiTrack) }))
    freezeOrThaw("a")
    expect("frozen" in s().song!.tracks[0]).toBe(false)
    expect(schritte()).toEqual(["track_freeze", "gain", "section_move", "track_thaw"])
  })
  it("jeder Befehl ist ein Schritt, Rückgängig führt ganz zurück", () => {
    const anfang = s().song
    const neu = newTrack("drums", "Beat")!
    expect((s().song!.tracks[3] as MidiTrack).instrument.drums).toBe(true)
    nameTrack(neu, "Trommel")
    colorTrack(neu, "#f472b6")
    dropTrack(neu, 0)
    expect(namen()).toBe("Trommel a b c")
    const kopie = runTrack("double", "a")!
    const geist = runTrack("ghost", "a")!
    const muster_von = (id: string) => (s().song!.tracks.find((t) => t.id === id) as MidiTrack).parts[0].pattern_id
    expect(muster_von(kopie)).not.toBe("p")
    expect(muster_von(geist)).toBe("p")
    runTrack("delete", "b")
    expect(schritte()).toEqual(["track_add", "track_rename", "track_color", "track_move", "track_double", "track_ghost", "track_delete"])
    for (let i = 0; i < 7; i++) s().undo()
    expect(s().song!.tracks).toBe(anfang!.tracks)
    expect(s().past).toEqual([])
  })

  it("Tastendrücke sind einzelne Schritte, eine gehaltene Taste ist einer", () => {
    runTrack("down", "a")
    runTrack("down", "a")
    expect([namen(), schritte().length]).toEqual(["b c a", 2])
    runTrack("up", "a")
    runTrack("up", "a", true)
    expect([namen(), schritte().length]).toEqual(["a b c", 3])
  })

  it("ohne Wirkung kein Schritt: am Rand, eigene Lücke, gleicher Name", () => {
    runTrack("up", "a")
    runTrack("down", "c")
    dropTrack("b", 1)
    dropTrack("b", 2)
    nameTrack("a", "a")
    colorTrack("a", null)
    runTrack("delete", "fehlt")
    expect([namen(), schritte()]).toEqual(["a b c", []])
  })

  it("zu viele Spuren: Meldung statt Änderung, die nächste Änderung räumt sie weg", async () => {
    await s().close()
    useStudio.setState({ status: "saved" })
    await s().adopt("p1", lied(...Array.from({ length: LIMITS.tracks }, (_, i) => `t${i}`)))
    const voll = s().song
    expect(newTrack("midi", "x")).toBeUndefined()
    expect(runTrack("ghost", "t0")).toBeUndefined()
    expect(s().song).toBe(voll)
    expect(failureText(useEditNotice.getState().error, "de", "")).toContain("Mehr als 64 Spuren")
    runTrack("delete", "t0")
    expect(useEditNotice.getState().error).toBeNull()
  })
})

describe("Lücke beim Ziehen", () => {
  const box = (left: number, top: number) => ({ left, right: left + 100, top, bottom: top + 20 })
  it("untereinander zählt die Mitte jeder Zeile", () => {
    const zeilen = [box(0, 0), box(0, 24), box(0, 48)]
    expect([-50, 9, 11, 40, 500].map((y) => gapAt(zeilen, 0, y, "y"))).toEqual([0, 0, 1, 2, 3])
  })
  it("nebeneinander mit Umbruch zählt erst die Reihe, dann die Mitte", () => {
    const zwei = [box(0, 0), box(110, 0), box(0, 24), box(110, 24)]
    expect([[10, 10], [60, 10], [900, 10], [10, 30], [170, 30], [900, 90]].map(([x, y]) => gapAt(zwei, x, y, "x"))).toEqual([0, 1, 2, 2, 4, 4])
  })
  it("die Lücken neben dem Eintrag lassen ihn, wo er ist", () => {
    expect([0, 1, 2, 3].map((gap) => placeFor(1, gap))).toEqual([0, 1, 1, 2])
  })
})
