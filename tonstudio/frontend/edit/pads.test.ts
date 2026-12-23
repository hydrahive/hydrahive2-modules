import { describe, expect, it } from "vitest"
import { isSong } from "../studio/songCheck"
import type { MidiTrack, Pad, Song, Track } from "../types"
import { changePad, clearPad, newPad, padOf, setPad } from "./pads"

const spur = (id: string, extra: Partial<MidiTrack> = {}): MidiTrack => ({
  id, name: id, role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [], ...extra,
})
const audio: Track = {
  id: "x", name: "", role: "full", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "audio", clips: [],
}
const KICK = "tonstudio/clips/kick.wav"
const lied = (...tracks: Track[]): Song => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [], patterns: {}, tracks,
  master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
})
const basis = () => lied(spur("t1", { pads: { 36: newPad(KICK), 42: { ...newPad("h.wav"), choke: 1 } }, transpose: 12 }), spur("t2"), audio)
const pads = (s: Song, i = 0) => (s.tracks[i] as MidiTrack).pads

describe("Eigene Samples", () => {
  it("setzen, ersetzen und lesen, alles andere bleibt dasselbe Objekt", () => {
    const s = basis()
    const n = setPad(s, "t1", 38, newPad("snare.wav"))
    expect(pads(n)).toEqual({ ...pads(s), 38: newPad("snare.wav") })
    expect([pads(n)![36] === pads(s)![36], n.tracks[1] === s.tracks[1], n.tracks[2] === audio, n.patterns === s.patterns]).toEqual([true, true, true, true])
    expect(pads(s)).not.toHaveProperty("38")
    expect(padOf(setPad(s, "t1", 36, newPad("neu.wav")).tracks[0], 36)).toEqual(newPad("neu.wav"))
    expect(pads(setPad(s, "t2", 0, newPad(KICK)), 1)).toEqual({ 0: newPad(KICK) })
    expect(isSong(setPad(n, "t2", 127, newPad(KICK)))).toBe(true)
  })
  it("padOf nimmt die Tonhöhe im Pattern, ohne Transponieren der Spur", () => {
    const [t1, t2] = basis().tracks
    expect([padOf(t1, 36)?.source_rel, padOf(t1, 48), padOf(t2, 36), padOf(audio, 36)]).toEqual([KICK, undefined, undefined, undefined])
    for (const pitch of [-1, 128, 36.5, NaN]) expect(padOf(t1, pitch)).toBeUndefined()
  })
  it("einzelne Einstellungen ändern", () => {
    const s = basis()
    const n = changePad(s, "t1", 36, { start_s: 0.1, end_s: 0.75, tune: -3.5, gain_db: -6, pan: -0.5, choke: 8 })
    expect(padOf(n.tracks[0], 36)).toEqual({ source_rel: KICK, start_s: 0.1, end_s: 0.75, tune: -3.5, gain_db: -6, pan: -0.5, choke: 8 })
    expect(pads(n)![42]).toBe(pads(s)![42])
    expect(padOf(changePad(n, "t1", 36, { end_s: null }).tracks[0], 36)!.end_s).toBeNull()
    expect(isSong(n)).toBe(true)
  })
  it("begrenzt und rundet Zahlen auf das, was der Server annimmt", () => {
    const wert = (part: Partial<Pad>) => padOf(changePad(basis(), "t1", 42, part).tracks[0], 42)
    expect(wert({ start_s: -5, tune: 99, gain_db: 99, pan: 9, choke: 99 })).toMatchObject({ start_s: 0, tune: 24, gain_db: 24, pan: 1, choke: 8 })
    expect(wert({ tune: -99, gain_db: -99, pan: -9, choke: -1 })).toMatchObject({ tune: -24, gain_db: -60, pan: -1, choke: 0 })
    expect(wert({ start_s: 0.12345, tune: 0.126, gain_db: 1.26, pan: 0.126, choke: 2.4 })).toMatchObject({ start_s: 0.123, tune: 0.13, gain_db: 1.3, pan: 0.13, choke: 2 })
    expect(Object.is(wert({ pan: -0.001, tune: 1 })!.pan, 0)).toBe(true)
  })
  it("Unbrauchbares ändert nichts", () => {
    const s = basis()
    const falsch: Partial<Pad>[] = [
      { source_rel: "" }, { source_rel: "x".repeat(501) }, { end_s: 0 }, { start_s: 1, end_s: 0.5 }, { start_s: 0.1, end_s: 0.1004 }, { source_rel: undefined },
      ...(["start_s", "end_s", "tune", "gain_db", "pan", "choke"] as const).flatMap((f) => [{ [f]: NaN }, { [f]: Infinity }]),
    ]
    for (const x of falsch) {
      expect(changePad(s, "t1", 36, x), JSON.stringify(x)).toBe(s)
      expect(setPad(s, "t2", 36, { ...newPad(KICK), ...x }), JSON.stringify(x)).toBe(s)
    }
    for (const pitch of [-1, 128, 1.5, NaN]) expect([setPad(s, "t1", pitch, newPad(KICK)), clearPad(s, "t1", pitch)]).toEqual([s, s])
    for (const id of ["x", "fehlt"]) expect([setPad(s, id, 36, newPad(KICK)), changePad(s, id, 36, { pan: 1 }), clearPad(s, id, 36)].every((n) => n === s)).toBe(true)
    expect(changePad(s, "t1", 60, { pan: 1 })).toBe(s)
    expect(setPad(s, "t1", 36, newPad(KICK))).toBe(s)
    expect(changePad(s, "t1", 36, {})).toBe(s)
  })
  it("wegnehmen, mit dem letzten verschwindet das Feld", () => {
    const s = basis()
    const eins = clearPad(s, "t1", 36)
    expect(pads(eins)).toEqual({ 42: pads(s)![42] })
    expect(pads(eins)![42]).toBe(pads(s)![42])
    expect("pads" in clearPad(eins, "t1", 42).tracks[0]).toBe(false)
    expect([clearPad(s, "t1", 60), clearPad(s, "t2", 36)].every((n) => n === s)).toBe(true)
  })
})
