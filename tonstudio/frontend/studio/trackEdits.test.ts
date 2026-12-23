import { describe, expect, it } from "vitest"
import type { MidiTrack, Song } from "../types"
import { removeSoundChanges, setGain, setPan, setSound, soundChanges, toggleMute, toggleSolo } from "./trackEdits"

const spur = (id: string) => ({
  id, kind: "midi", gain_db: 0, pan: 0, mute: false, solo: false, parts: [],
  instrument: { soundfont: "builtin", bank: 8, program: 24, drums: false, drum_map: "gm" },
}) as unknown as MidiTrack
const song = { title: "T", patterns: {}, tracks: [spur("a"), spur("b"), { id: "x", kind: "audio", gain_db: 0, pan: 0, mute: false, solo: false }] } as unknown as Song
const a = (s: Song) => s.tracks[0] as MidiTrack

describe("Spur ändern", () => {
  it("ändert nur die eine Spur, alles andere bleibt dasselbe Objekt", () => {
    const next = setGain(song, "a", -6)
    expect(a(next).gain_db).toBe(-6)
    expect(a(song).gain_db).toBe(0)
    expect(next.tracks[1]).toBe(song.tracks[1])
    expect(next.patterns).toBe(song.patterns)
  })
  it("hält die Grenzen des Song-Formats ein", () => {
    expect([-99, -60, -3.26, 24, 99].map((v) => a(setGain(song, "a", v)).gain_db)).toEqual([-60, -60, -3.3, 24, 24])
    expect([-2, -0.501, -0.001, 0.33, 2].map((v) => a(setPan(song, "a", v)).pan)).toEqual([-1, -0.5, 0, 0.33, 1])
  })
  it("ohne Änderung, mit unbekannter Spur oder ohne Zahl kommt derselbe Song zurück", () => {
    expect(setGain(song, "a", 0)).toBe(song)
    expect(setPan(song, "a", -0.001)).toBe(song)
    expect(setGain(song, "a", NaN)).toBe(song)
    expect(toggleMute(song, "fehlt")).toBe(song)
  })
  it("Stumm und Solo schalten um, auch bei Audiospuren", () => {
    expect(a(toggleMute(song, "a")).mute).toBe(true)
    expect(a(toggleMute(toggleMute(song, "a"), "a")).mute).toBe(false)
    expect(toggleSolo(song, "x").tracks[2].solo).toBe(true)
  })
  it("Wechsel zwischen Klang und Schlagzeug setzt Bank, Programm und Schlagzeug zusammen", () => {
    const kit = setSound(song, "a", { soundfont: "builtin", bank: 0, program: 40, drums: true })
    expect(a(kit).instrument).toEqual({ soundfont: "builtin", bank: 0, program: 40, drums: true, drum_map: "gm" })
    const eigen = setSound(kit, "a", { soundfont: "e".repeat(32), bank: 3, program: 1, drums: false })
    expect(a(eigen).instrument).toMatchObject({ soundfont: "e".repeat(32), bank: 3, program: 1, drums: false })
    expect(setSound(song, "a", a(song).instrument)).toBe(song)
    expect(setSound(song, "x", a(kit).instrument)).toBe(song)
  })
})

describe("Instrumentwechsel im Stück", () => {
  const block = (pattern_id: string) => ({ id: pattern_id, pattern_id, tick_start: 0, length: 960, offset: 0, mute: false })
  const muster = (...events: unknown[]) => ({ name: "", length: 960, notes: [[0, 1, 60, 1]], events })
  const mit = (aParts: string[], bParts: string[]) => ({
    ...song, tracks: [{ ...spur("a"), parts: aParts.map(block) }, { ...spur("b"), parts: bParts.map(block) }],
    patterns: {
      p: muster([0, "cc", 7, 90], [100, "cc", 0, 8], [100, "cc", 32, 1], [100, "program", 5], [200, "bend", 1], [300, "program", 6]),
      q: muster([0, "cc", 64, 127]), "p-2": muster(),
    },
  }) as unknown as Song

  it("zählt je Pattern einmal", () => {
    const s = mit(["p", "p", "q"], ["q"])
    expect([soundChanges(s.patterns, a(s)), soundChanges(s.patterns, s.tracks[1] as MidiTrack)]).toEqual([2, 0])
  })
  it("entfernt Wechsel samt Bankwahl, alles andere bleibt", () => {
    const s = mit(["p", "q"], ["q"]), next = removeSoundChanges(s, "a")
    expect(next.patterns.p.events).toEqual([[0, "cc", 7, 90], [200, "bend", 1]])
    expect(next.patterns.p.notes).toBe(s.patterns.p.notes)
    expect([next.patterns.q, next.tracks[0]]).toEqual([s.patterns.q, s.tracks[0]])
    expect(s.patterns.p.events).toHaveLength(6)
  })
  it("ein Pattern, das auch eine andere Spur benutzt, bleibt unverändert: Die Spur bekommt eine Kopie", () => {
    const s = mit(["p", "p", "q"], ["p"]), next = removeSoundChanges(s, "a")
    expect(next.patterns.p).toBe(s.patterns.p)
    expect(next.patterns["p-2"]).toBe(s.patterns["p-2"])
    expect(next.tracks[1]).toBe(s.tracks[1])
    expect(a(next).parts.map((x) => x.pattern_id)).toEqual(["p-3", "p-3", "q"])
    expect(soundChanges(next.patterns, a(next))).toBe(0)
  })
  it("ohne Wechsel derselbe Song", () => {
    const s = mit(["q"], ["p"])
    expect([removeSoundChanges(s, "a"), removeSoundChanges(s, "fehlt")]).toEqual([s, s])
    expect(removeSoundChanges(s, "a")).toBe(s)
  })
})
