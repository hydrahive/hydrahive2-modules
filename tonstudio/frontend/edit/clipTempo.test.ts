import { describe, expect, it } from "vitest"
import { clipPieces } from "../engine/loopPieces"
import { songSeconds } from "../studio/facts"
import { leanSong } from "../studio/export/range"
import type { AudioTrack, Clip, Section, Song } from "../types"
import { clipEnd, fitClipsToBars, glueClips, lengthOf, setClipTempo, setFade, splitClips, stretchClips, suggestClipBars, trimEnd, trimStart } from "./clips"
import { moveSection } from "./sections"
import { setTempo } from "./tempo"

const clip = (id: string, t_start: number, more: Partial<Clip> = {}): Clip => ({ id, source_rel: "a.wav", t_start, src_start: 1, src_end: 5, gain_db: 0, fade_in: 0, fade_out: 0, ...more })
const T = 1920
const lied = (...clips: Clip[]) => ({
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], bpm: 120, chords: [], patterns: {}, master: {}, score: {}, lyrics: {},
  tracks: [{ id: "a", kind: "audio", name: "a", clips, sends: {}, automation: [] }],
  sections: ["x", "y", "z"].map((id, n): Section => ({ id, name: id, kind: "verse", tick_start: n * T, tick_end: (n + 1) * T, lyrics_section: null })),
}) as unknown as Song
const clips = (s: Song) => (s.tracks[0] as AudioTrack).clips
const dauer = () => 6

describe("Tempo setzen", () => {
  it("der Anfang bleibt, die Länge ändert sich, bei 1 verschwindet das Feld", () => {
    const s = lied(clip("c1", 2), clip("c2", 20)), schnell = setClipTempo(s, ["c1"], 2)
    expect(clips(schnell)[0]).toEqual({ ...clips(s)[0], tempo: 2 }); expect(lengthOf(clips(schnell)[0])).toBe(2); expect(clipEnd(clips(schnell)[0])).toBe(4)
    expect(clips(schnell)[1]).toBe(clips(s)[1]); expect(clips(setClipTempo(schnell, ["c1"], 1))[0]).toStrictEqual(clips(s)[0])
  })
  it("ohne Wirkung derselbe Song, sonst in den Grenzen", () => {
    const s = lied(clip("c1", 2))
    expect(setClipTempo(s, ["c1"], 1)).toBe(s); expect(setClipTempo(s, ["c1"], NaN)).toBe(s); expect(setClipTempo(s, ["weg"], 2)).toBe(s)
    expect(clips(setClipTempo(s, ["c1"], 9))[0].tempo).toBe(2); expect(clips(setClipTempo(s, ["c1"], 0))[0].tempo).toBe(0.5)
  })
  it("Blenden behalten ihre Sekunden und passen hinein", () => {
    const s = lied(clip("c1", 0, { fade_in: 1.5, fade_out: 1 }))
    expect(clips(setClipTempo(s, ["c1"], 0.5))[0]).toMatchObject({ fade_in: 1.5, fade_out: 1 }); expect(clips(setClipTempo(s, ["c1"], 2))[0]).toMatchObject({ fade_in: 1.5, fade_out: 0.5 })
  })
  it("geteilte Teile bleiben nahtlos und rücken zusammen nach", () => {
    const s = splitClips(lied(clip("c1", 2)), ["c1"], 3.3), ids = clips(s).map((c) => c.id)
    const zurueck = glueClips(setClipTempo(s, ids, 0.8), ids)
    expect(clips(zurueck)).toHaveLength(1); expect(clips(zurueck)[0]).toMatchObject({ t_start: 2, src_start: 1, src_end: 5, tempo: 0.8 })
  })
  it("verschiedene Tempi lassen sich nicht kleben", () => {
    const s = splitClips(lied(clip("c1", 2)), ["c1"], 4), t = setClipTempo(s, [clips(s)[1].id], 2)
    expect(glueClips(t, clips(t).map((c) => c.id))).toBe(t)
  })
})

describe("Auf Länge und Takte", () => {
  it("Ziellänge in Sekunden", () => {
    const s = lied(clip("c1", 2))
    expect(clips(stretchClips(s, ["c1"], 5))[0].tempo).toBe(0.8); expect(lengthOf(clips(stretchClips(s, ["c1"], 99))[0])).toBe(8); expect(stretchClips(s, ["c1"], 0)).toBe(s)
  })
  it("ganze Takte mit Vorschlag, auch ab der Taktmitte", () => {
    const s = lied(clip("c1", 1, { src_end: 4.7 }))
    expect(suggestClipBars(s, clips(s))).toBe(2); expect(lengthOf(clips(fitClipsToBars(s, ["c1"]))[0])).toBeCloseTo(4, 8)
    expect(lengthOf(clips(fitClipsToBars(s, ["c1"], 3))[0])).toBeCloseTo(6, 8); expect(fitClipsToBars(s, ["c1"], 8)).toBe(s); expect(fitClipsToBars(s, ["c1"], 1.5)).toBe(s)
  })
  it("es zählt das Tempo an der Stelle des Clips", () => {
    const s = setTempo(lied(clip("c1", 4)), 2 * T, 60)
    expect(suggestClipBars(s, clips(s))).toBe(1)
  })
})

describe("Bearbeiten mit eigenem Tempo", () => {
  const s = lied(clip("c1", 2, { tempo: 2 }))          // 2 bis 4 s
  it("kürzen rechnet in die Datei um", () => {
    expect(clips(trimStart(s, ["c1"], 0.5))[0]).toMatchObject({ t_start: 2.5, src_start: 2 }); expect(clips(trimStart(s, ["c1"], -9))[0]).toMatchObject({ t_start: 1.5, src_start: 0 })
    expect(clips(trimEnd(s, ["c1"], -0.5, dauer))[0].src_end).toBe(4); expect(clips(trimEnd(s, ["c1"], 9, dauer))[0].src_end).toBe(6)
  })
  it("teilen und kleben", () => {
    const g = splitClips(s, ["c1"], 2.5)
    expect(clips(g).map((c) => [c.t_start, c.src_start, c.src_end, c.tempo])).toEqual([[2, 1, 2, 2], [2.5, 2, 5, 2]]); expect(clips(glueClips(g, clips(g).map((c) => c.id)))).toEqual(clips(s))
    expect(splitClips(s, ["c1"], 4.5)).toBe(s); expect(clips(setFade(s, ["c1"], "fade_out", 9))[0].fade_out).toBe(2)
  })
  it("Songablauf umbauen und zurück ergibt denselben Clip", () => {
    const lang = lied(clip("c1", 1, { src_start: 0, src_end: 8, tempo: 2 }))          // 1 bis 5 s, über zwei Grenzen
    const um = moveSection(lang, "x", 2)
    for (const c of clips(um)) expect(c.tempo).toBe(2)
    expect(clips(um).reduce((n, c) => n + lengthOf(c), 0)).toBeCloseTo(4, 9)
    expect(clips(moveSection(um, "x", 0))).toHaveLength(1)
  })
  it("Songende und Bereich des Exports", () => {
    expect(songSeconds(s)).toBe(4); expect(clips(leanSong(s, { from: 4.5, to: 6 } as never))).toEqual([]); expect(clips(leanSong(s, { from: 3.5, to: 6 } as never))).toHaveLength(1)
  })
})

describe("Stücke für die Wiedergabe", () => {
  const datei = { duration: 6 } as AudioBuffer, gedehnt = { buffer: { duration: 2 } as AudioBuffer, from: 1 }
  const s = lied(clip("c1", 2, { tempo: 2 }))
  it("still, bis der gedehnte Klang da ist, nie im falschen Tempo", () => {
    expect(clipPieces(clips(s), () => datei)).toEqual([]); expect(clipPieces(clips(s), () => datei, () => gedehnt)).toMatchObject([{ at: 2, offset: 0, length: 2, buffer: gedehnt.buffer }])
  })
  it("geteilt ist es wieder ein Stück", () => {
    const [p, ...rest] = clipPieces(clips(splitClips(s, ["c1"], 2.7)), () => datei, () => gedehnt)
    expect(rest).toEqual([]); expect(p.offset).toBe(0); expect(p.length).toBeCloseTo(2, 9)
  })
})
