// Reglerstand an den Nahtstellen des Songablaufs: Jede Stelle hat danach denselben Stand wie vorher an ihrer
// Ursprungsstelle. Gemessen am Kanal des echten Klang-Kerns.
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import { tempoClock } from "../core/time"
import type { MidiEvent, MidiTrack, Note, Part, Pattern, Section, Song } from "../types"
import { deleteSection, duplicateSection, moveSection } from "./sections"
import { synthStates } from "./synthState.test.helper"

const T = 1920
const pat = (length: number, notes: Note[], events: MidiEvent[] = []): Pattern =>
  ({ name: "P", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events })
const block = (id: string, pattern_id: string, tick_start: number, length: number, mute = false): Part =>
  ({ id, pattern_id, tick_start, length, offset: 0, mute })
const spur = (id: string, ...parts: Part[]) => ({
  id, kind: "midi", name: id, transpose: 0, velocity_offset: 0, delay_ms: 0, parts, automation: [],
  instrument: { soundfont: "builtin", bank: 0, program: 24, drums: false, drum_map: "gm" },
}) as unknown as MidiTrack
const teil = (id: string, tick_start: number, tick_end: number): Section => ({ id, name: id, kind: "verse", tick_start, tick_end, lyrics_section: null })
const lied = (patterns: Song["patterns"], ...tracks: MidiTrack[]): Song => ({
  title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  chords: [], sections: [teil("a", 0, T), teil("b", T, 2 * T), teil("c", 2 * T, 3 * T)], patterns, tracks, lyrics: { ref: null }, score: { ref: null },
}) as unknown as Song

const viertel = (bis: number): Note[] => Array.from({ length: bis / 480 }, (_, i): Note => [i * 480, 400, 60, 100])
/** Wie ein Import: Einstellungen einmal am Anfang, dazu Umfang des Tonhöhenrads (RPN 0) und ein Rad, das stehen bleibt */
const KOPF: MidiEvent[] = [[0, "cc", 7, 127], [0, "cc", 10, 51], [0, "cc", 91, 115], [0, "cc", 0, 8], [0, "program", 56],
  [0, "cc", 101, 0], [0, "cc", 100, 0], [0, "cc", 6, 12], [900, "bend", 9000], [1000, "cc", 1, 40], [1100, "pressure", 30]]
const importiert = () => lied({ p: pat(3 * T, viertel(3 * T), KOPF) }, spur("t", block("b1", "p", 0, 3 * T)))

const midi = (s: Song, id: string) => s.tracks.find((t) => t.id === id) as MidiTrack
/** Kanalzustand der Spur an Songstellen in Ticks */
function stand(s: Song, id: string, ticks: number[]): string[] {
  const clock = tempoClock(s.tempo_map)
  return synthStates(midi(s, id), flattenSong(s).find((t) => t.trackId === id)!.events, ticks.map((t) => clock.toSeconds(t) + 1e-7))
}
/** `stuecke`: [alt von, alt bis, neu]. Verglichen wird, solange auf der Spur noch etwas kommt. */
function gleicherStand(alt: Song, neu: Song, stuecke: [number, number, number][]): void {
  for (const { id } of alt.tracks) {
    const ende = Math.max(0, ...midi(neu, id).parts.map((p) => p.tick_start + p.length))
    for (const [von, bis, nach] of stuecke) {
      const stellen = [0, 1, 239, 480, 901, 1001, 1101, 1500, bis - von - 1].filter((x) => x < bis - von && nach + x < ende).sort((a, b) => a - b)
      expect(stand(neu, id, stellen.map((x) => nach + x))).toEqual(stand(alt, id, stellen.map((x) => von + x)))
    }
  }
}

describe("Regler stehen nur in Abschnitt 1", () => {
  it("Abschnitt 1 löschen: Der Rest behält Lautstärke, Panorama, Hall, Instrument und Tonhöhenrad", () => {
    const s = importiert()
    gleicherStand(s, deleteSection(s, "a"), [[T, 3 * T, 0]])
  })
  it("Abschnitt 1 nach hinten: auch er selbst beginnt wie vorher in Grundstellung", () => {
    const s = importiert()
    gleicherStand(s, moveSection(s, "a", 3 * T), [[T, 3 * T, 0], [0, T, 2 * T]])
    gleicherStand(s, moveSection(s, "a", 2 * T), [[T, 2 * T, 0], [0, T, T], [2 * T, 3 * T, 2 * T]])
  })
  it("Abschnitt 1 verdoppeln: Die Kopie beginnt in Grundstellung", () => {
    const s = importiert()
    gleicherStand(s, duplicateSection(s, "a"), [[0, T, 0], [0, 3 * T, T]])
  })
  it("klingt an der Nahtstelle nichts, stimmt der Stand beim nächsten Block", () => {
    const s = lied({ k: pat(480, [], KOPF.slice(0, 5)), n: pat(480, viertel(480)) }, spur("t", block("b1", "k", 0, 480), block("b2", "n", 2 * T + 960, 480)))
    const n = deleteSection(s, "a")
    expect(stand(n, "t", [T + 960])).toEqual(stand(s, "t", [2 * T + 960]))
    expect(midi(n, "t").parts).toHaveLength(2)
  })
})

describe("Nebenwirkungen", () => {
  it("Geister-Kopien und fremde Blöcke bleiben unberührt, stumme Blöcke zählen nicht", () => {
    const patterns = { k: pat(T, viertel(T), KOPF), g: pat(T, viertel(T)), m: pat(T, [], [[0, "cc", 7, 1]]) }
    const s = lied(patterns, spur("t", block("b1", "k", 0, T), block("m", "m", 0, T, true), block("b2", "g", T, T), block("b3", "g", 2 * T, T)), spur("ohne", block("b4", "g", T, 2 * T)))
    const n = deleteSection(s, "a")
    gleicherStand(s, n, [[T, 3 * T, 0]])
    expect(midi(n, "t").parts.map((p) => [p.pattern_id, p.length])).toEqual([["state1", 1], ["g", T], ["g", T]])
    expect([n.patterns.g === patterns.g, n.patterns.k === patterns.k]).toEqual([true, true])
    expect(midi(n, "ohne").parts.map((p) => p.pattern_id)).toEqual(["g"])
    expect(n.patterns.state1.events).toContainEqual([0, "cc", 7, 127])
    expect(n.patterns.state1.events.filter((e) => e[1] === "cc" && e[2] === 11)).toEqual([])
  })
  it("50-mal hin und zurück häuft nichts an", () => {
    const s = importiert(), einmal = moveSection(s, "a", 3 * T)
    let n = s
    for (let i = 0; i < 50; i++) {
      n = moveSection(n, "a", 3 * T)
      expect(n).toEqual(einmal)
      n = moveSection(n, "a", 0)
      expect(n).toEqual(s)
    }
  })
  it("Verdoppeln und wieder Löschen räumt die Stand-Blöcke auf", () => {
    let n = importiert()
    for (let i = 0; i < 20; i++) n = deleteSection(duplicateSection(n, "a"), "s1")
    expect(n).toEqual(importiert())
  })
})
