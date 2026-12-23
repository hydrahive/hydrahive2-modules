// Tempo- und Taktwechsel. Audio-Clips werden an ihrer Songstelle in Ticks verglichen.
import { describe, expect, it } from "vitest"
import { barAt } from "../core/bars"
import { tempoClock } from "../core/time"
import type { AudioTrack, Clip, Song } from "../types"
import { LIMITS } from "./limits"
import { deleteSignature, deleteTempo, moveSignature, moveTempo, setSignature, setTempo } from "./tempo"

const T = 1920
const clip = (id: string, t_start: number, dauer = 1, src_start = 0, source_rel = "a.wav"): Clip => ({ id, source_rel, t_start, src_start, src_end: src_start + dauer, gain_db: 0, fade_in: 0, fade_out: 0 })
const lied = (o: Partial<Song> = {}, ...clips: Clip[]): Song => ({
  title: "T", bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], patterns: {},
  tracks: [{ id: "m", kind: "midi", parts: [] }, { id: "x", kind: "audio", clips }, { id: "y", kind: "audio", clips: [] }], ...o,
}) as unknown as Song
const tempi = (s: Song) => s.tempo_map.map((p) => [p.tick, p.bpm])
const takte = (s: Song) => s.signature_map.map((p) => [p.tick, `${p.num}/${p.den}`])
const clips = (s: Song) => (s.tracks[1] as AudioTrack).clips
const stellen = (s: Song) => clips(s).map((c) => Math.round(tempoClock(s.tempo_map).toTicks(c.t_start) * 1000) / 1000)
const map = (...p: [number, number][]) => p.map(([tick, bpm]) => ({ tick, bpm }))
const sig = (...p: [number, number, number][]) => p.map(([tick, num, den]) => ({ tick, num, den }))

describe("Tempowechsel", () => {
  it("setzen und ändern, bpm folgt dem ersten Eintrag", () => {
    const s = lied(), n = setTempo(s, T + 0.4, 90)
    expect([tempi(n), n.bpm, n.tempo_map[0] === s.tempo_map[0]]).toEqual([[[0, 120], [T, 90]], 120, true])
    const m = setTempo(n, 0, 100.5)
    expect([tempi(m), m.bpm, m.tempo_map[1] === n.tempo_map[1]]).toEqual([[[0, 100.5], [T, 90]], 100.5, true])
    expect([setTempo(s, 0, 9999).bpm, setTempo(s, 0, -3).bpm]).toEqual([400, 1])
  })
  it("verschieben und löschen, der erste bleibt bei 0", () => {
    const s = lied({ tempo_map: map([0, 120], [T, 90], [2 * T, 60]) })
    expect(tempi(moveTempo(s, T, 3 * T))).toEqual([[0, 120], [2 * T, 60], [3 * T, 90]])
    expect(tempi(moveTempo(s, T, 2 * T))).toEqual([[0, 120], [2 * T, 90]])
    expect(tempi(deleteTempo(s, T))).toEqual([[0, 120], [2 * T, 60]])
    for (const n of [moveTempo(s, 0, T), moveTempo(s, T, 0), moveTempo(s, T, -5), moveTempo(s, 7, 9), moveTempo(s, T, NaN), deleteTempo(s, 0), deleteTempo(s, 7), setTempo(s, T, 90), setTempo(s, NaN, 90), setTempo(s, T, NaN)]) expect(n).toBe(s)
  })
  it("Audio-Clips bleiben an ihrer Songstelle, Länge und Ausschnitt ändern sich nicht", () => {
    const s = lied({}, clip("c1", 0), clip("c2", 1.5, 2, 3), clip("c3", 4.25))      // Ticks 0, 1440, 4080
    const n = setTempo(s, T, 60)
    expect(clips(n).map((c) => c.t_start)).toEqual([0, 1.5, 6.5])
    expect(stellen(n)).toEqual([0, 1440, 4080])
    expect(clips(n)[2]).toEqual({ ...clips(s)[2], t_start: 6.5 })
    expect([clips(n)[0] === clips(s)[0], clips(n)[1] === clips(s)[1], n.tracks[0] === s.tracks[0], n.tracks[2] === s.tracks[2]]).toEqual([true, true, true, true])
    for (const m of [setTempo(n, 0, 77), moveTempo(n, T, 700), deleteTempo(n, T), setTempo(n, 4080, 200)]) expect(stellen(m)).toEqual([0, 1440, 4080])
    expect(clips(deleteTempo(n, T)).map((c) => c.t_start)).toEqual([0, 1.5, 4.25])
    const spaet = setTempo(s, 9 * T, 60)
    expect(spaet.tracks).toBe(s.tracks)
  })
  it("geschnittene Aufnahmen bleiben lückenlos, andere Nachbarn nicht", () => {
    const n = setTempo(lied({}, clip("cut1", 3, 1, 2), clip("c1", 1, 2), clip("c2", 4, 1, 0, "b.wav")), 0, 60)
    expect(clips(n).map((c) => [c.id, c.t_start])).toEqual([["cut1", 4], ["c1", 2], ["c2", 8]])
  })
  it("höchstens so viele Wechsel wie im Backend", () => {
    const s = lied({ tempo_map: Array.from({ length: LIMITS.points }, (_, tick) => ({ tick, bpm: 100 })) })
    expect(setTempo(s, 5, 90).tempo_map).toHaveLength(LIMITS.points)
    expect(() => setTempo(s, LIMITS.points, 90)).toThrow("20.000")
  })
})

describe("Taktwechsel", () => {
  it("setzen rastet auf Taktstriche, time_signature folgt dem ersten Eintrag, Clips bleiben", () => {
    const s = lied({}, clip("c1", 3)), n = setSignature(s, T + 700, 3, 4)
    expect([takte(n), n.time_signature, n.tracks === s.tracks, n.signature_map[0] === s.signature_map[0]]).toEqual([[[0, "4/4"], [T, "3/4"]], "4/4", true, true])
    expect(barAt(n.signature_map, T + 1440)).toMatchObject({ bar: 3, beat: 1 })
    expect(takte(setSignature(n, T + 1500, 6, 8))).toEqual([[0, "4/4"], [T, "3/4"], [T + 1440, "6/8"]])
    const m = setSignature(n, 0, 7, 8)
    expect([takte(m), m.time_signature]).toEqual([[[0, "7/8"], [T, "3/4"]], "7/8"])
    expect(takte(setSignature(n, T, 5, 4))).toEqual([[0, "4/4"], [T, "5/4"]])
    expect(takte(setSignature(s, 300, 3, 4))).toEqual([[0, "3/4"]])
  })
  it("verschieben rastet auf die Taktstriche ohne diesen Wechsel", () => {
    const s = lied({ signature_map: sig([0, 4, 4], [T, 3, 4], [4 * T, 6, 8]) })
    expect(takte(moveSignature(s, T, 2 * T + 100))).toEqual([[0, "4/4"], [2 * T, "3/4"], [4 * T, "6/8"]])
    expect(takte(moveSignature(s, T, 4 * T))).toEqual([[0, "4/4"], [4 * T, "3/4"]])
    expect(takte(deleteSignature(s, T))).toEqual([[0, "4/4"], [4 * T, "6/8"]])
  })
  it("ohne Wirkung derselbe Song", () => {
    const s = lied({ signature_map: sig([0, 4, 4], [T, 3, 4]) })
    for (const n of [setSignature(s, T, 3, 4), setSignature(s, T + 1440, 3, 4), setSignature(s, 0, 0, 4), setSignature(s, 0, 100, 4), setSignature(s, 0, 4, 3), setSignature(s, 0, 2.5, 4), setSignature(s, NaN, 3, 4),
      moveSignature(s, 0, T), moveSignature(s, T, 5), moveSignature(s, T, T + 9), moveSignature(s, 7, T), moveSignature(s, T, NaN), deleteSignature(s, 0), deleteSignature(s, 7)]) expect(n).toBe(s)
  })
})
