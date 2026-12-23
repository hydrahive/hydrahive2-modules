// Spuren ändern. Ob die Kopie gleich klingt, zeigen die Ereignislisten des Klangmotors.
import { describe, expect, it } from "vitest"
import { SongEventCache } from "../engine/songEvents"
import type { AudioTrack, MidiTrack, Pattern, Song } from "../types"
import { LIMITS } from "./limits"
import { addedTracks, addTrack, deleteTrack, duplicateTrack, moveTrack, renameTrack, setTrackColor } from "./tracks"

const P: Pattern = { name: "P", kind: "notes", length: 960, grid: { steps: 16, swing: 0 }, notes: [[0, 400, 60, 100], [480, 300, 62, 90]], events: [[0, "cc", 7, 90]] }
const leer = {
  title: "T", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  chords: [], sections: [], patterns: { p: P }, tracks: [], lyrics: { ref: null }, score: { ref: null },
} as unknown as Song
const block = (id: string, tick_start: number) => ({ id, pattern_id: "p", tick_start, length: 960, offset: 0, mute: false })
/** t1 MIDI mit zwei verbundenen Blöcken, t2 Schlagzeug, t3 Audio mit einem Clip */
function basis(): Song {
  const s = (["midi", "drums", "audio"] as const).reduce((x, kind, i) => addTrack(x, { kind, name: ["Bass", "Drums", "Gesang"][i] }), leer)
  const [a, b, c] = s.tracks as [MidiTrack, MidiTrack, AudioTrack]
  return { ...s, tracks: [
    { ...a, gain_db: -3, parts: [block("b1", 0), block("cut1", 960)] }, b,
    { ...c, clips: [{ id: "c1", source_rel: "a.wav", t_start: 1, src_start: 0, src_end: 2, gain_db: 0, fade_in: 0, fade_out: 0 }] },
  ] }
}
const namen = (s: Song) => s.tracks.map((t) => t.name)
const klang = (s: Song, id: string) => new SongEventCache().read(s).tracks.find((t) => t.trackId === id)!.events

describe("Spuren", () => {
  it("anlegen: MIDI, Schlagzeug, Audio, am Ende oder an einem Platz", () => {
    const s = basis()
    expect(s.tracks.map((t) => [t.id, t.kind, t.role])).toEqual([["t1", "midi", "other"], ["t2", "midi", "drums"], ["t3", "audio", "full"]])
    expect((s.tracks[1] as MidiTrack).instrument).toMatchObject({ soundfont: "builtin", drums: true })
    const n = addTrack(s, { kind: "midi", name: "x".repeat(130), index: 1 })
    expect([n.tracks[1].id, n.tracks[1].name.length, n.tracks[0] === s.tracks[0], addedTracks(s, n)]).toEqual(["t4", 120, true, ["t4"]])
  })
  it("umbenennen, färben, sortieren; ohne Wirkung derselbe Song", () => {
    const s = basis()
    expect(namen(renameTrack(s, "t2", "Beat"))).toEqual(["Bass", "Beat", "Gesang"])
    const rot = setTrackColor(s, "t1", "#Ff0000")
    expect([rot.tracks[0].color, setTrackColor(rot, "t1", null).tracks[0].color]).toEqual(["#Ff0000", null])
    expect(namen(moveTrack(s, "t1", 2))).toEqual(["Drums", "Gesang", "Bass"])
    expect(namen(moveTrack(s, "t3", -5))).toEqual(["Gesang", "Bass", "Drums"])
    expect(moveTrack(moveTrack(s, "t1", 2), "t1", 0)).toEqual(s)
    expect(moveTrack(s, "t1", 1).tracks[1]).toBe(s.tracks[0])
    for (const n of [renameTrack(s, "t1", "Bass"), renameTrack(s, "fehlt", "x"), setTrackColor(s, "t1", "red"), setTrackColor(s, "t1", null), moveTrack(s, "t1", 0), moveTrack(s, "t3", 99), moveTrack(s, "t1", NaN), moveTrack(s, "fehlt", 0), duplicateTrack(s, "fehlt"), deleteTrack(s, "fehlt")]) expect(n).toBe(s)
  })
  it("duplizieren: klingt gleich, eigene Patterns, die Blöcke der Kopie bleiben verbunden", () => {
    const s = basis(), n = duplicateTrack(s, "t1")
    expect(namen(n)).toEqual(["Bass", "Bass 2", "Drums", "Gesang"])
    expect(n.tracks[1]).toMatchObject({ id: "t4", gain_db: -3 })
    expect((n.tracks[1] as MidiTrack).parts.map((p) => [p.id, p.pattern_id])).toEqual([["b2", "p1"], ["cut2", "p1"]])
    expect(klang(n, "t4")).toEqual(klang(s, "t1"))
    const anders = { ...n, patterns: { ...n.patterns, p1: { ...P, notes: [] } } }
    expect([klang(anders, "t1"), klang(anders, "t4").length]).toEqual([klang(s, "t1"), 2])
    expect(namen(duplicateTrack(n, "t4"))).toEqual(["Bass", "Bass 2", "Bass 3", "Drums", "Gesang"])
  })
  it("duplizieren als Geister-Kopie und mit Audio", () => {
    const s = basis(), g = duplicateTrack(s, "t1", true), a = duplicateTrack(s, "t3")
    expect(g.patterns).toBe(s.patterns)
    expect((g.tracks[1] as MidiTrack).parts.map((p) => p.pattern_id)).toEqual(["p", "p"])
    expect((a.tracks[3] as AudioTrack).clips).toEqual([{ ...(s.tracks[2] as AudioTrack).clips[0], id: "c2" }])
  })
  it("löschen", () => {
    const s = basis(), n = deleteTrack(s, "t1")
    expect([namen(n), n.patterns === s.patterns, n.tracks[0] === s.tracks[1]]).toEqual([["Drums", "Gesang"], true, true])
  })
  it("höchstens so viele Spuren und Daten wie im Backend", () => {
    let s = basis()
    while (s.tracks.length < LIMITS.tracks) s = addTrack(s, { kind: "midi" })
    expect(() => addTrack(s, { kind: "audio" })).toThrow("64 Spuren")
    expect(() => duplicateTrack(s, "t1")).toThrow("64 Spuren")
    const b = basis(), dick = { ...b, tracks: [{ ...b.tracks[0], automation: [{ x: "ä".repeat(1_100_000) }] }, ...b.tracks.slice(1)] }
    expect(() => duplicateTrack(dick, "t1")).toThrow("zu groß")
  })
})
