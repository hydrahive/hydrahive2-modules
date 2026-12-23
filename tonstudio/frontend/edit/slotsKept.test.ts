// Patterns auf den Plätzen A bis H überstehen alles, was Patterns aufräumt, kopiert oder ersetzt.
import { beforeEach, describe, expect, it } from "vitest"
import { possible } from "../studio/blockActions"
import { frozenTouched, removeSoundChanges, soundChanges } from "../studio/trackEdits"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Section, Song } from "../types"
import { clipParts, pasteParts } from "./clipboard"
import { groupTracks, duplicateGroup } from "./groups"
import { dropUnusedPatterns, LIMITS, withinLimits } from "./limits"
import { deleteParts, glueParts, releaseParts, splitParts } from "./parts"
import { deleteSection, duplicateSection, moveSection } from "./sections"
import { deleteTrack, duplicateTrack } from "./tracks"

const T = 1920
const pat = (name: string, notes: Note[] = [[0, 100, 36, 100]], events: MidiEvent[] = []): Pattern =>
  ({ name, kind: "drums", length: T, grid: { steps: 16, swing: 0 }, notes, events })
const block = (id: string, pattern_id: string, tick_start: number): Part => ({ id, pattern_id, tick_start, length: T, offset: 0, mute: false })
const spur = (id: string, slots: MidiTrack["slots"], ...parts: Part[]): MidiTrack => ({
  id, name: id, role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], kind: "midi",
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true, drum_map: "gm" }, transpose: 0, velocity_offset: 0, delay_ms: 0, parts, ...(slots && { slots }),
})
const teil = (id: string, takt: number): Section => ({ id, name: id, kind: "verse", tick_start: takt * T, tick_end: (takt + 1) * T, lyrics_section: null })
/** Platz A liegt auch in zwei Blöcken, Platz B in keinem, „frei“ benutzt niemand. */
let s: Song
beforeEach(() => {
  s = {
    id: "s", title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
    chords: [], sections: [teil("s1", 0), teil("s2", 1), teil("s3", 2)], lyrics: { ref: null }, score: { ref: null },
    patterns: { a: pat("A"), b: pat("B"), c: pat("C"), frei: pat("frei") },
    tracks: [spur("t1", { A: "a", B: "b" }, block("b1", "a", 0), block("b2", "a", T), block("b3", "c", 2 * T)), spur("t2", undefined, block("b4", "c", 0))],
  } as unknown as Song
})
const midi = (x: Song, i = 0) => x.tracks[i] as MidiTrack
const ids = (x: Song) => Object.keys(x.patterns).sort()

describe("Aufräumen", () => {
  it("behält Patterns auf Plätzen, auch ohne Block, und nur die", () => {
    expect(ids(dropUnusedPatterns(s))).toEqual(["a", "b", "c"])
    const leer = deleteParts(s, ["b1", "b2", "b3", "b4"])
    expect(ids(dropUnusedPatterns(leer))).toEqual(["a", "b"])
    const sauber = dropUnusedPatterns(s)
    expect(dropUnusedPatterns(sauber)).toBe(sauber)
    expect(ids(dropUnusedPatterns(deleteTrack(leer, "t1")))).toEqual([])
  })
  it("auch wenn der Platz im Song knapp wird", () => {
    const viele = Object.fromEntries(Array.from({ length: LIMITS.patterns }, (_, i) => [`x${i}`, pat("x", [])]))
    expect(ids(withinLimits({ ...s, patterns: { ...s.patterns, ...viele } }))).toEqual(["a", "b", "c"])
  })
})

describe("Spur und Gruppe duplizieren", () => {
  it("eigene Patterns auch auf den Plätzen, Platz und Block bleiben verbunden", () => {
    const n = duplicateTrack(s, "t1")
    expect(midi(n, 1).slots).toEqual({ A: "p1", B: "p3" })
    expect(midi(n, 1).parts.map((p) => p.pattern_id)).toEqual(["p1", "p1", "p2"])
    expect([n.patterns.p3, n.patterns.p3 === s.patterns.b, n.patterns.b === s.patterns.b]).toEqual([s.patterns.b, false, true])
    expect(midi(n)).toBe(midi(s))
    expect("slots" in midi(duplicateTrack(s, "t2"), 2)).toBe(false)
  })
  it("Geister-Kopie: dieselben Patterns", () => {
    const n = duplicateTrack(s, "t1", true)
    expect(midi(n, 1).slots).toEqual({ A: "a", B: "b" })
    expect(n.patterns).toBe(s.patterns)
  })
  it("in einer Gruppe", () => {
    const g = groupTracks(s, ["t1", "t2"], "G")
    const n = duplicateGroup(g, g.groups![0].id)
    const kopie = midi(n, 2)
    expect(Object.keys(kopie.slots!)).toEqual(["A", "B"])
    expect(kopie.slots!.A).toBe(kopie.parts[0].pattern_id)
    expect(n.patterns[kopie.slots!.B!]).toEqual(s.patterns.b)
    expect(Object.values(kopie.slots!)).not.toContain("a")
  })
})

describe("Songablauf und Blöcke", () => {
  it("Takte löschen, verdoppeln und verschieben lässt die Plätze unberührt", () => {
    for (const n of [deleteSection(s, "s1"), duplicateSection(s, "s2"), moveSection(s, "s1", 3 * T)]) {
      expect(n).not.toBe(s)
      expect(midi(n).slots).toBe(midi(s).slots)
      expect([n.patterns.a, n.patterns.b]).toEqual([s.patterns.a, s.patterns.b])
    }
  })
  it("ein Stand-Pattern auf einem Platz fliegt beim Umbau nicht hinaus", () => {
    const stand: Pattern = { ...pat("", [], [[0, "cc", 7, 30]]), length: 1 }
    const mit = {
      ...s, patterns: { ...s.patterns, state1: stand },
      tracks: [spur("t1", { H: "state1" }, { ...block("state1", "state1", 0), length: 1 }, block("b1", "a", 0)), s.tracks[1]],
    }
    const n = deleteSection(mit, "s1")
    expect(midi(n).parts).toEqual([])
    expect(n.patterns.state1).toBe(stand)
  })
  it("Lösen: Der Platz behält das Original, auch beim letzten Block", () => {
    const n = releaseParts(s, ["b1", "b2"])
    expect(midi(n).parts.map((p) => p.pattern_id)).toEqual(["p1", "p2", "c"])
    expect([midi(n).slots, n.patterns.a]).toEqual([{ A: "a", B: "b" }, s.patterns.a])
    expect(releaseParts(n, ["b1", "b2"])).toBe(n)
  })
  it("Das Menü bietet Lösen an, wenn nur ein Platz mitbenutzt", () => {
    const einer = deleteParts(s, ["b2"])
    expect(possible(einer, new Set(["b1"]), 0).release).toBe(true)
    expect(possible(releaseParts(einer, ["b1"]), new Set(["b1"]), 0).release).toBe(false)
  })
  it("Teilen, Kleben, Kopieren und Einfügen lassen die Plätze stehen", () => {
    const geteilt = splitParts(s, ["b1"], 480)
    const geklebt = glueParts(s, ["b1", "b2", "b3"])
    const eingefuegt = pasteParts(s, clipParts(s, ["b1"])!, 5 * T)
    for (const n of [geteilt, geklebt, eingefuegt]) {
      expect(midi(n).slots).toBe(midi(s).slots)
      expect([dropUnusedPatterns(n).patterns.a, dropUnusedPatterns(n).patterns.b]).toEqual([s.patterns.a, s.patterns.b])
    }
    expect(midi(eingefuegt).parts.at(-1)!.pattern_id).toBe("p1")
  })
})

describe("Instrumentwechsel und Einfrieren", () => {
  const wechsel: MidiEvent[] = [[0, "program", 8], [5, "cc", 7, 90]]
  it("entfernt Wechsel auch auf Plätzen, geteilte Patterns bleiben für die andere Spur", () => {
    const mit = { ...s, patterns: { ...s.patterns, b: pat("B", [], wechsel) }, tracks: [s.tracks[0], { ...midi(s, 1), slots: { C: "b" as const } }] }
    expect(soundChanges(mit.patterns, midi(mit))).toBe(1)
    const n = removeSoundChanges(mit, "t1")
    expect(midi(n).slots).toEqual({ A: "a", B: "b-2" })
    expect(n.patterns["b-2"].events).toEqual([[5, "cc", 7, 90]])
    expect([n.patterns.b, n.tracks[1]]).toEqual([mit.patterns.b, mit.tracks[1]])
    expect(midi(n).parts.map((p) => p.pattern_id)).toEqual(["a", "a", "c"])
  })
  it("ein geänderter Platz ohne Block weckt keine eingefrorene Spur", () => {
    const eis = { ...s, tracks: [{ ...midi(s), frozen: true as const }, s.tracks[1]] }
    expect(frozenTouched(eis, { ...eis, patterns: { ...eis.patterns, b: pat("neu") } })).toBeUndefined()
    expect(frozenTouched(eis, { ...eis, patterns: { ...eis.patterns, a: pat("neu") } })).toBe("t1")
  })
})
