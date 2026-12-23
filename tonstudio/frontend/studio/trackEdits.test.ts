import { describe, expect, it } from "vitest"
import type { MidiTrack, Song } from "../types"
import { setGain, setPan, setSound, toggleMute, toggleSolo } from "./trackEdits"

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
