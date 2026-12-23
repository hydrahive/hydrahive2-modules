import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import type { MidiTrack, Note, Part, Pattern, Song, Track } from "../types"
import { clipParts, pasteParts } from "./clipboard"
import { LIMITS } from "./limits"
import { paintPart } from "./paint"
import { deleteSection } from "./sections"
import { isStateId } from "./seamState"

const T = 1920
const pat = (pitch: number, events: Pattern["events"] = []): Pattern =>
  ({ name: `P${pitch}`, kind: "notes", length: T, grid: { steps: 16, swing: 0 }, notes: [0, 480, 960, 1440].map((t): Note => [t, 240, pitch, 90]), events })
const block = (id: string, pattern_id: string, tick_start: number, length = T, offset = 0): Part => ({ id, pattern_id, tick_start, length, offset, mute: false })
const spur = (id: string, parts: Part[], drums = false) => ({
  id, kind: "midi", name: id.toUpperCase(), transpose: 0, velocity_offset: 0, delay_ms: 0, mute: false, solo: false, parts,
  instrument: { soundfont: "builtin", bank: 0, program: drums ? 0 : 33, drums, drum_map: "gm" },
}) as unknown as MidiTrack
const audio = { id: "x", kind: "audio", clips: [] } as unknown as Track
const lied = (id: string, patterns: Song["patterns"], ...tracks: Track[]) => ({
  id, title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  chords: [], sections: [], patterns, tracks, lyrics: { ref: null }, score: { ref: null },
}) as unknown as Song
const teile = (s: Song, id: string) => (s.tracks.find((t) => t.id === id) as MidiTrack).parts
/** [Anfang in Ticks, Tonhöhe] bei 120 BPM */
const toene = (s: Song, id: string) => flattenSong(s).find((t) => t.trackId === id)!.events
  .flatMap((e) => (e.type === "on" ? [[Math.round(e.time * 960), e.pitch]] : []))
/** b1 und b3 teilen sich ein Pattern, b2 ist ein Ausschnitt. */
const basis = () => lied("s1", { p: pat(60), q: pat(62) }, spur("a", [block("b1", "p", T), block("b2", "q", 2 * T, 960, 480)]), audio, spur("b", []), spur("c", [block("b3", "p", T)], true))

describe("Zwischenablage", () => {
  it("im selben Song: gleiche Spuren, gleiche Abstände, eigene Patterns, Geister bleiben untereinander verbunden", () => {
    const s = basis(), clip = clipParts(s, ["b1", "b2", "b3"])!
    expect([clip.length, clip.lane, clip.tracks.length]).toEqual([T + 960, 0, 3])
    const n = pasteParts(s, clip, 10_000)
    expect(toene(n, "a").slice(6)).toEqual(toene(s, "a").map(([t, h]) => [t - T + 10_000, h]))
    expect(toene(n, "c").slice(4)).toEqual(toene(s, "c").map(([t, h]) => [t - T + 10_000, h]))
    const [neu, andere] = [teile(n, "a")[2], teile(n, "c")[1]]
    expect(neu.pattern_id).toBe(andere.pattern_id)
    expect(["p", "q"]).not.toContain(neu.pattern_id)
    expect([n.patterns.p === s.patterns.p, n.tracks[1] === audio, n.tracks[2] === s.tracks[2]]).toEqual([true, true, true])
    expect(new Set(n.tracks.flatMap((t) => (t.kind === "midi" ? t.parts.map((p) => p.id) : []))).size).toBe(6)
  })
  it("gilt weiter, wenn das Original danach geändert oder gelöscht wird", () => {
    const s = basis(), clip = clipParts(s, ["b1"])!
    const leer = { ...s, patterns: {}, tracks: [spur("a", [])] }
    expect(toene(pasteParts(leer, clip, 0), "a")).toEqual([[0, 60], [480, 60], [960, 60], [1440, 60]])
  })
  it("in einen anderen Song: eigene Patterns trotz gleicher IDs, die Spuren nach ihrem Platz", () => {
    const clip = clipParts(basis(), ["b2", "b3"])!
    const ziel = lied("s2", { p: pat(99) }, audio, spur("u", [block("b1", "p", 0)]), spur("v", []), spur("w", []))
    const n = pasteParts(ziel, clip, 480)
    expect([n.patterns.p === ziel.patterns.p, Object.keys(n.patterns)]).toEqual([true, ["p", "p1", "p2"]])
    expect(toene(n, "u")).toEqual([[0, 99], [480, 99], [960, 99], [1440, 99], [480 + T, 62], [960 + T, 62]].sort((a, b) => a[0] - b[0]))
    expect(teile(n, "v")).toEqual([])
    expect(toene(n, "w").map((x) => x[0])).toEqual([480, 960, 1440, 1920])
  })
  it("fehlende Spuren entstehen mit Namen und Klang, auch in einem leeren Song", () => {
    const n = pasteParts(lied("s2", {}, spur("u", [])), clipParts(basis(), ["b1", "b3"])!, 0)
    expect(n.tracks.map((t) => [t.name, (t as MidiTrack).instrument.program, (t as MidiTrack).instrument.drums, (t as MidiTrack).parts.length]))
      .toEqual([["U", 33, false, 1], ["B", 33, false, 0], ["C", 0, true, 1]])
    expect(pasteParts(lied("s3", {}), clipParts(basis(), ["b3"])!, 0).tracks).toHaveLength(1)
  })
  it("Stand-Blöcke des Songablaufs: nie dabei, und neue Blöcke stehen dahinter", () => {
    const s = deleteSection({ ...lied("s1", { p: pat(60, [[0, "cc", 7, 55]]), q: pat(62) }, spur("a", [block("b1", "p", 0), block("b2", "q", T)])),
      sections: [{ id: "x", name: "", kind: "intro", tick_start: 0, tick_end: T, lyrics_section: null }] }, "x")
    const [stand] = teile(s, "a")
    expect(isStateId(stand.id)).toBe(true)
    expect(clipParts(s, [stand.id])).toBeNull()
    const clip = clipParts(s, [stand.id, "b2"])!
    expect(clip.tracks[0].parts).toHaveLength(1)
    for (const n of [pasteParts(s, clip, 5000), paintPart(s, "a", { at: 5000, from: 5000, to: 6000 })]) {
      expect(teile(n, "a")[0]).toBe(stand)
      expect(teile(n, "a").map((p) => isStateId(p.id))).toEqual([true, false, false])
    }
  })
  it("Grenzen: verständlicher Fehler, nichts gewählt ergibt nichts", () => {
    const voll = lied("s1", { p: pat(60) }, spur("a", Array.from({ length: LIMITS.parts }, (_, i) => block(`b${i}`, "p", i * T))))
    expect(() => pasteParts(voll, clipParts(voll, ["b1"])!, 0)).toThrow("2.000 Blöcke")
    expect(clipParts(basis(), ["fehlt"])).toBeNull()
  })

  it("eine Klangbank, die es hier nicht gibt, wird durch die mitgelieferte ersetzt, nur an der neuen Spur", () => {
    const eigen = lied("s1", { p: pat(60) }, { ...spur("a", [block("b1", "p", 0)]), instrument: { soundfont: "eigen", bank: 3, program: 5, drums: false, drum_map: "gm" } } as Track)
    const clip = clipParts(eigen, ["b1"])!
    const klang = (hat: boolean) => (pasteParts(lied("s2", {}), clip, 0, () => hat).tracks[0] as MidiTrack).instrument
    expect(klang(false)).toMatchObject({ soundfont: "builtin", bank: 0, program: 5 })
    expect(klang(true)).toMatchObject({ soundfont: "eigen", bank: 3, program: 5 })
    expect((pasteParts(eigen, clip, T, () => false).tracks[0] as MidiTrack).instrument.soundfont).toBe("eigen")
  })
})
