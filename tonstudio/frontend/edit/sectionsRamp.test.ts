// Songablauf mit Tempo-Rampen: Jedes Stück behält sein Tempo, auch wenn der Schnitt mitten in einer Rampe liegt.
import { describe, expect, it } from "vitest"
import { tempoAt, tempoClock } from "../core/time"
import type { AudioTrack, Section, Song, TempoPoint } from "../types"
import { deleteSection, duplicateSection, moveSection } from "./sections"

const T = 1920
const section = (id: string, tick_start: number, tick_end: number): Section => ({ id, name: id, kind: "verse", tick_start, tick_end, lyrics_section: null })
/** A, B, C mit je zwei Takten. Die Rampe läuft von der Mitte von A bis zur Mitte von C. */
const RAMP: TempoPoint[] = [{ tick: 0, bpm: 90 }, { tick: T, bpm: 80, ramp: true }, { tick: 5 * T, bpm: 160 }]
const song = (tempo_map = RAMP, clips: unknown[] = []) => ({
  title: "T", bpm: tempo_map[0].bpm, time_signature: "4/4", tempo_map, signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [],
  sections: [section("a", 0, 2 * T), section("b", 2 * T, 4 * T), section("c", 4 * T, 6 * T)], patterns: {},
  tracks: clips.length ? [{ id: "x", kind: "audio", name: "x", clips, automation: [] }] : [], lyrics: { ref: null }, score: { ref: null },
}) as unknown as Song

/** Vergleicht das Tempo im Stück ab `from` mit dem ab `at`. Der letzte Tick eines Stücks darf fest stehen. */
function sameTempo(before: Song, after: Song, from: number, at: number, length: number): void {
  for (let t = 0; t < length - 1; t += 37) {
    expect(Math.abs(tempoAt(after.tempo_map, at + t) - tempoAt(before.tempo_map, from + t)), `Tick ${from + t}`).toBeLessThan(1e-9)
  }
  const [x, y] = [tempoClock(before.tempo_map), tempoClock(after.tempo_map)]
  expect(Math.abs(y.toSeconds(at + length) - y.toSeconds(at) - (x.toSeconds(from + length) - x.toSeconds(from)))).toBeLessThan(1e-4)
}
const start = (s: Song, id: string) => s.sections.find((x) => x.id === id)!.tick_start

describe("Schnitt mitten in der Rampe", () => {
  it("verschieben: alle Stücke behalten ihr Tempo", () => {
    const s = song()
    const n = moveSection(s, "b", 0)
    for (const id of ["a", "b", "c"]) sameTempo(s, n, start(s, id), start(n, id), 2 * T)
    expect(n.bpm).toBe(n.tempo_map[0].bpm)
  })
  it("löschen und verdoppeln", () => {
    const s = song()
    const less = deleteSection(s, "b")
    sameTempo(s, less, 0, 0, 2 * T)
    sameTempo(s, less, 4 * T, 2 * T, 2 * T)
    const more = duplicateSection(s, "b")
    sameTempo(s, more, 0, 0, 4 * T)
    sameTempo(s, more, 2 * T, 4 * T, 4 * T)
  })
  it.each([["a", 6 * T], ["b", 0], ["b", 6 * T], ["c", 0]])("%s nach %i und zurück stellt die alte Rampe her, auch 50-mal", (id, to) => {
    const s = song()
    const back = start(s, id) < to ? start(s, id) : start(s, id) + 2 * T
    let n = s
    for (let i = 0; i < 50; i++) n = moveSection(moveSection(n, id, to), id, back)
    expect(n.tempo_map).toHaveLength(s.tempo_map.length)
    n.tempo_map.forEach((p, i) => {
      expect([p.tick, !!p.ramp]).toEqual([s.tempo_map[i].tick, !!s.tempo_map[i].ramp])
      expect(p.bpm).toBeCloseTo(s.tempo_map[i].bpm, 6)
    })
  })
  it("Verdoppeln und die Kopie löschen auch", () => {
    const n = duplicateSection(song(), "b")
    const copy = n.sections.filter((x) => x.name === "b")[1]
    expect(deleteSection(n, copy.id).tempo_map).toHaveLength(RAMP.length)
  })
})

it("eine Rampe genau bis zur Grenze läuft nicht auf das zu, was danach folgt", () => {
  const s = song([{ tick: 0, bpm: 60, ramp: true }, { tick: 2 * T, bpm: 180 }, { tick: 4 * T, bpm: 100 }])
  const n = deleteSection(s, "b")
  sameTempo(s, n, 0, 0, 2 * T)
  sameTempo(s, n, 4 * T, 2 * T, 2 * T)
})

it("gleiches Tempo mit und ohne Rampe ist nicht dasselbe", () => {
  // C beginnt mit einer Rampe bei 120, davor gilt fest 120
  const s = song([{ tick: 0, bpm: 120 }, { tick: 2 * T, bpm: 70 }, { tick: 4 * T, bpm: 120, ramp: true }, { tick: 6 * T, bpm: 200 }])
  const n = deleteSection(s, "b")
  sameTempo(s, n, 4 * T, 2 * T, 2 * T)
})

it("ein Clip über der Schnittstelle zerfällt nicht in Splitter und wächst wieder zusammen", () => {
  const s = song([{ tick: 0, bpm: 40, ramp: true }, { tick: 6 * T, bpm: 240 }], [
    { id: "c1", source_rel: "a.wav", t_start: 1, src_start: 0, src_end: 20, gain_db: 0, fade_in: 0, fade_out: 0 }])
  const clips = (x: Song) => (x.tracks[0] as AudioTrack).clips
  const there = moveSection(s, "a", 6 * T)
  expect(clips(there).every((c) => c.src_end - c.src_start > 0.01)).toBe(true)
  const back = moveSection(there, "a", 0)
  expect(clips(back)).toHaveLength(1)
  expect(clips(back)[0].t_start).toBeCloseTo(1, 3)
  expect(clips(back)[0].src_end).toBeCloseTo(20, 3)
})
