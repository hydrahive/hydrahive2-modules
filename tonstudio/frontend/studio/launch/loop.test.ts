import { beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/shared/api-client", () => ({ api: {} }))
vi.mock("@/features/auth/useAuthStore", () => ({ useAuthStore: { getState: () => ({ username: "a", token: "" }) } }))
vi.mock("../../engine/soundfont", () => ({ loadSoundfont: vi.fn() }))

import { newLoop } from "../../edit/loops"
import type { AudioTrack, LibraryItem, Song } from "../../types"
import { useStudio } from "../store"
import { lanesOf, padState } from "./deviceModel"
import { addLoopTrack, dropLoop, loopAt, setLoopBars, setLoopFile, setLoopGain, trimLoop, useLoopSpot, wholeLoop } from "./loopActions"
import { loopFit } from "./loopFit"

const lied = (id = "s1") => ({
  id, title: "T", version: 1, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {},
  tracks: [{ id: "a", kind: "audio", name: "Alt", clips: [] }] }) as unknown as Song
const datei = (source_rel: string, duration: number) => ({ source_rel, duration }) as LibraryItem
const st = () => useStudio.getState()
const spur = () => st().song!.tracks[1] as AudioTrack
const schritte = () => st().past.map((x) => x.label)

beforeEach(async () => { useStudio.setState({ song: null, status: "saved", past: [], future: [] }); await st().adopt("p1", lied()) })

describe("Loops auf den Pads", () => {
  it("Spur anlegen, belegen, einstellen, tauschen und leeren, jeder Handgriff ein Schritt", () => {
    const id = addLoopTrack("Loops")!, spot = { trackId: id, slot: "A" } as const
    expect([spur().name, useLoopSpot.getState().spot]).toEqual(["Loops", spot])
    setLoopFile(spot, datei("x.wav", 8)); setLoopFile(spot, datei("x.wav", 8))
    expect(spur().slots).toEqual({ A: { ...newLoop("x.wav", 4) } })
    setLoopBars(spot, 2); setLoopGain(spot, -3); setLoopGain(spot, -6); trimLoop(spot, "start", 1, 8); trimLoop(spot, "end", 9, 8)
    expect(loopAt(st().song!, spot)?.loop).toEqual({ source_rel: "x.wav", start_s: 1, end_s: null, bars: 2, gain_db: -6 })
    wholeLoop(spot); setLoopFile(spot, datei("y.wav", 2))
    expect(loopAt(st().song!, spot)?.loop).toEqual({ source_rel: "y.wav", start_s: 0, end_s: null, bars: 1, gain_db: -6 })
    dropLoop(spot); expect(spur().slots).toBeUndefined()
    expect(schritte()).toEqual(["track_add", "loop_set", "loop_bars", "loop_gain", "loop_trim", "loop_trim", "loop_set", "loop_clear"])
  })
  it("anderer Song: Das Feld geht zu, gelöschte Spur: nichts zu zeigen", async () => {
    const id = addLoopTrack("Loops")!; expect(loopAt(st().song!, { trackId: id, slot: "A" })?.loop).toBeUndefined()
    expect(loopAt(st().song!, { trackId: "weg", slot: "A" })).toBeNull()
    useStudio.setState({ status: "saved" }); await st().adopt("p1", lied("s2")); expect(useLoopSpot.getState().spot).toBeNull()
  })
  it("Audiospuren haben eine Spalte, ihre Pads leuchten wie die anderen", () => {
    const id = addLoopTrack("Loops")!; setLoopFile({ trackId: id, slot: "B" }, datei("x.wav", 8))
    expect(lanesOf(st().song!).map((l) => l.track.id)).toEqual(["a", id])
    expect([padState(spur(), "A", undefined), padState(spur(), "B", undefined), padState(spur(), "B", { now: "B", next: undefined })]).toEqual(["empty", "filled", "plays"])
  })
  it("passt er zu den Takten? genau, schneller, langsamer, geschnitten, mit Stille", () => {
    const art = (sekunden: number, bars: number) => loopFit(lied(), newLoop("x.wav", bars), sekunden)
    expect([art(8, 4), art(8.8, 4), art(7.2, 4), art(12, 4), art(3, 4), loopFit(lied(), newLoop("x", 1), null)]).toEqual([
      { kind: "exact", percent: 0 }, { kind: "faster", percent: 10 }, { kind: "slower", percent: 10 }, { kind: "cut", percent: 50 }, { kind: "gap", percent: 62.5 }, null])
  })
})
