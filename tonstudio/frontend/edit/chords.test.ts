import { describe, expect, it } from "vitest"
import type { Song } from "../types"
import { chordName, chordTones, parseChord, QUALITIES, spellChord, type Quality } from "./chordNames"
import { chordAt, deleteChord, moveChord, setChord } from "./chords"
import { LIMITS, MAX_TICK } from "./limits"

const T = 1920
const lied = (...chords: Song["chords"]): Song => ({ title: "T", tempo_map: [], signature_map: [], chords, sections: [], patterns: {}, tracks: [] }) as unknown as Song
const C = { tick: 0, name: "C" }, G = { tick: T, name: "G" }, F = { tick: 2 * T, name: "F" }

describe("Akkordnamen", () => {
  it.each([
    ["C", "C"], ["c", "C"], ["Cmaj", "C"], ["C-Dur", "C"], ["CM", "C"], ["a-Moll", "Am"], ["Amin", "Am"], ["A-", "Am"], ["D minor", "Dm"],
    ["G7", "G7"], ["CM7", "Cmaj7"], ["Cma7", "Cmaj7"], ["CΔ", "Cmaj7"], ["Cj7", "Cmaj7"], ["Cm7", "Cm7"], ["C-7", "Cm7"], ["Cmin7", "Cm7"],
    ["B°", "Bdim"], ["Co", "Cdim"], ["C+", "Caug"], ["Dsus", "Dsus4"], ["Dsus2", "Dsus2"], ["E6", "E6"], ["A9", "A9"],
    ["C/E", "C/E"], ["c / e", "C/E"], ["C/C", "C"], ["F#m7/C#", "F#m7/C#"], ["B♭/D", "Bb/D"], ["F♯", "F#"],
    ["H7", "B7"], ["Hm/F#", "Bm/F#"], ["bb", "Bb"], ["b", "B"], ["N.C.", "N.C."], ["nc", "N.C."], ["No Chord", "N.C."],
  ])("liest %s als %s", (text, name) => expect(chordName(text)).toBe(name))
  it("lässt unbekannte Namen stehen, höchstens 40 Zeichen", () => {
    for (const name of ["C7#9", "C-maj7", "Am7b5", "Cadd9", "C6/9", "Refrain", "C/X", "toString", "Cconstructor"]) {
      expect([chordName(name), parseChord(name), chordTones(name)]).toEqual([name, null, null])
    }
    expect([chordName("  C7  alt "), chordName(" "), [...chordName("🎸".repeat(50))].length]).toEqual(["C7 alt", "", 40])
  })
  it("Töne: Grundton zuerst, Bass auch außerhalb des Akkords", () => {
    expect(["C", "Am", "G7", "Bdim", "Caug", "C9", "F/G", "D/F#", "N.C."].map(chordTones)).toEqual([
      { tones: [0, 4, 7], bass: 0 }, { tones: [9, 0, 4], bass: 9 }, { tones: [7, 11, 2, 5], bass: 7 }, { tones: [11, 2, 5], bass: 11 },
      { tones: [0, 4, 8], bass: 0 }, { tones: [0, 4, 7, 10, 2], bass: 0 }, { tones: [5, 9, 0], bass: 7 }, { tones: [2, 6, 9], bass: 6 }, { tones: [], bass: null },
    ])
  })
  it("schreibt Vorzeichen nach Tonart und Grundton", () => {
    const S = (root: number, q: Quality, bass = root, key: string | null = null) => spellChord(root, q, bass, key)
    expect([S(2, "", 6), S(0, "m", 3), S(8, "m", 11), S(10, "", 2), S(1, "m"), S(8, "dim"), S(5, "", 7)]).toEqual(["D/F#", "Cm/Eb", "G#m/B", "Bb/D", "C#m", "G#dim", "F/G"])
    expect([S(8, "", 8, "E major"), S(10, "", 10, "D major"), S(6, "", 6, "Db major"), S(6, "", 6, "Gb major"), S(6, "", 6, "F# major"), S(8, "", 8, "C minor"), S(3, "m", 3, "C# minor"), S(1, "", 1, "irgendwas")])
      .toEqual(["G#", "Bb", "Gb", "Gb", "F#", "Ab", "D#m", "Db"])
  })
  it("jeder selbst geschriebene Name wird mit denselben Tönen wieder gelesen", () => {
    for (const key of [null, "C major", "E major", "Eb minor", "Gb major"]) for (const q of Object.keys(QUALITIES) as Quality[]) {
      for (let root = 0; root < 12; root++) for (let bass = 0; bass < 12; bass++) {
        const name = spellChord(root, q, bass, key)
        expect([name, chordName(name), chordTones(name)]).toEqual([name, name, { tones: QUALITIES[q].map((n) => (root + n) % 12), bass }])
      }
    }
  })
})

describe("Akkord-Spur", () => {
  it("setzen und ändern: sortiert, einheitlich, unberührte Einträge bleiben dieselben Objekte", () => {
    const s = lied(C, F), n = setChord(s, T + 0.3, "g-Dur")
    expect(n.chords).toEqual([C, G, F])
    expect([n.chords[0] === C, n.chords[2] === F, s.chords.length]).toEqual([true, true, 2])
    expect(setChord(n, T, "Hm").chords[1]).toEqual({ tick: T, name: "Bm" })
    expect(setChord(s, 5, "C7#9").chords[1].name).toBe("C7#9")
  })
  it("verschieben, auch vor andere, auf andere und an den Rand", () => {
    const s = lied(C, G, F)
    expect(moveChord(s, 2 * T, 500).chords.map((c) => [c.tick, c.name])).toEqual([[0, "C"], [500, "F"], [T, "G"]])
    expect(moveChord(s, 2 * T, T).chords.map((c) => c.name)).toEqual(["C", "F"])
    expect([moveChord(s, T, -9).chords[0], moveChord(s, T, 1e12).chords[2].tick]).toEqual([{ tick: 0, name: "G" }, MAX_TICK])
    const fremd = lied({ tick: 0, name: "c7 ALT" })
    expect(moveChord(fremd, 0, 10).chords).toEqual([{ tick: 10, name: "c7 ALT" }])
  })
  it("löschen, und was an einer Stelle gilt", () => {
    const s = lied(F, C, G)
    expect(deleteChord(s, T).chords).toEqual([F, C])
    expect([chordAt(s, T - 1), chordAt(s, T), chordAt(s, 9 * T), chordAt(lied(G), 0)]).toEqual([C, G, F, undefined])
  })
  it("ohne Wirkung derselbe Song", () => {
    const s = lied(C, G)
    for (const n of [setChord(s, 0, "c"), setChord(s, 0, "  "), setChord(s, NaN, "F"), moveChord(s, T, T), moveChord(s, 5, 9), moveChord(s, T, NaN), deleteChord(s, 5)]) expect(n).toBe(s)
  })
  it("höchstens so viele Einträge wie im Backend", () => {
    const s = lied(...Array.from({ length: LIMITS.points }, (_, tick) => ({ tick, name: "C" })))
    expect(setChord(s, 7, "G").chords).toHaveLength(LIMITS.points)
    expect(() => setChord(s, LIMITS.points, "G")).toThrow("20.000 Akkorde")
  })
})
