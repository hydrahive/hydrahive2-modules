// Vergleich von Mix-Ständen: Es ändert sich nur, was zu hören ist. Den Ton misst der Browserlauf.
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Song } from "../../types"
import { setGain, toggleMute } from "../trackEdits"

const player = vi.hoisted(() => ({ mix: null as ((s: unknown) => unknown) | null, sent: 0 }))
vi.mock("../player", () => ({ setOtherMix: (next: never) => { player.mix = next }, resend: () => { player.sent++ }, usePlayer: { getState: () => ({}) }, seek: () => undefined }))
const { useStudio } = await import("../store")
const m = await import("./mixActions")

const spur = (id: string) => ({ id, name: id, kind: "audio", role: "full", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], clips: [] })
const lied = (id = "s") => ({ id, version: 1, title: "T", tracks: [spur("t1"), spur("t2")], patterns: {}, sections: [], chords: [], tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null } }) as unknown as Song
const st = () => useStudio.getState(), song = () => st().song!
const laut = (db: number) => st().change("gain", (s) => setGain(s, "t1", db))
/** Lautstärke von t1, wie sie zu hören ist */
const gehoert = () => ((player.mix ? player.mix(song()) : song()) as Song).tracks[0].gain_db
const ids = () => song().mixes!.map((x) => x.id)

beforeEach(() => {
  useStudio.setState({ song: null }); useStudio.setState({ song: lied(), past: [], future: [], status: "saved" })
  laut(-6); m.storeMix("Leise"); laut(3); m.storeMix("Laut"); laut(-1)          // jetzt −1, gesichert −6 und 3
})

describe("Anhören", () => {
  it("umschalten lässt Song, Verlauf und Speicherstand in Ruhe, der jetzige Mix ist gleich wieder da", () => {
    const [vorher, past, status] = [song(), st().past, st().status]
    m.beginCompare(); expect([m.useMixes.getState().b, gehoert()]).toEqual([ids()[1], -1])
    m.hearSide("b"); expect(gehoert()).toBe(3)
    m.pickSide("b", ids()[0]); expect(gehoert()).toBe(-6)
    m.pickSide("a", ids()[1]); m.hearSide("a"); expect(gehoert()).toBe(3)
    m.pickSide("b", ids()[0]); m.hearNow(); expect([gehoert(), player.mix, m.useMixes.getState()]).toEqual([-1, null, expect.objectContaining({ a: ids()[1], b: ids()[0], side: null })])
    expect([song() === vorher, st().past === past, st().status === status]).toEqual([true, true, true])
  })
  it("am Mischpult drehen führt zurück zum jetzigen Mix, Noten und Umbenennen nicht", () => {
    m.beginCompare(); m.hearSide("b")
    st().change("title", (s) => ({ ...s, title: "Neu" })); m.nameMix(ids()[0], "Ganz leise"); expect(gehoert()).toBe(3)
    st().change("mute", (s) => toggleMute(s, "t2")); expect([gehoert(), song().tracks[1].mute]).toEqual([-1, true])
    m.hearSide("b"); st().undo(); expect(gehoert()).toBe(-1)
  })
  it("der gehörte Stand wird gelöscht oder überschrieben, oder ein anderer Song geht auf", () => {
    m.beginCompare(); m.hearSide("b"); m.dropMix(ids()[1]); expect([gehoert(), m.useMixes.getState().b]).toEqual([-1, m.NOW])
    m.pickSide("b", ids()[0]); expect(gehoert()).toBe(-6); m.replaceMix(ids()[0]); expect(gehoert()).toBe(-1)
    useStudio.setState({ song: lied("anderer") }); expect([player.mix, m.useMixes.getState().loaded]).toEqual([null, null])
  })
  it("Stand übernehmen ist ein Schritt, Rückgängig holt den bisherigen Mix zurück", () => {
    const n = st().past.length
    m.beginCompare(); m.hearSide("b"); m.keepHeard(); expect([song().tracks[0].gain_db, gehoert(), player.mix, st().past.length]).toEqual([3, 3, null, n + 1])
    st().undo(); expect([song().tracks[0].gain_db, gehoert()]).toEqual([-1, -1])
  })
})

describe("Stände", () => {
  const jetzt = () => { const x = m.currentMix(song(), m.useMixes.getState().loaded); return x && [x.mix.name, x.changed] }
  it("zeigt den eingestellten und sagt, wenn danach gedreht wurde", () => {
    expect(jetzt()).toEqual(["Laut", true]); m.loadMix(ids()[0]); expect(jetzt()).toEqual(["Leise", false])
    laut(-2); expect(jetzt()).toEqual(["Leise", true]); laut(3); expect(jetzt()).toEqual(["Laut", false])
    m.dropMix(ids()[0]); m.dropMix(ids()[0]); expect([jetzt(), "mixes" in song()]).toEqual([null, false])
  })
  it("Namen und Zeiten", () => {
    expect(m.freeName(song().mixes!, (n) => `Mix ${n}`)).toBe("Mix 3"); m.nameMix(ids()[0], "Mix 3"); m.nameMix(ids()[1], "  ")
    expect([m.freeName(song().mixes!, (n) => `Mix ${n}`), song().mixes![1].name]).toEqual(["Mix 4", "Laut"])
    const wann = new Date(2026, 11, 24, 9, 5)
    expect([m.whenText(wann.toISOString(), "de", wann), m.whenText(wann.toISOString(), "de", new Date(2027, 0, 1)), m.whenText("x", "de")]).toEqual(["09:05", "24.12.26, 09:05", ""])
  })
})
