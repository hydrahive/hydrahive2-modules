import { describe, expect, it } from "vitest"
import { fadeAt } from "../engine/fades"
import { clipPieces } from "../engine/loopPieces"
import type { AudioTrack, Clip, Section, Song } from "../types"
import {
  addedClips, clipEnd, copyClips, crossfadeClips, deleteClips, doubleClips, glueClips, lengthOf, moveClips, setClipGain, setFade, splitClips, stepClipGain, trimEnd, trimStart,
} from "./clips"
import { moveSection } from "./sections"

const clip = (id: string, t_start: number, more: Partial<Clip> = {}): Clip => ({ id, source_rel: "a.wav", t_start, src_start: 1, src_end: 5, gain_db: 0, fade_in: 0, fade_out: 0, ...more })
const spur = (id: string, ...clips: Clip[]) => ({ id, kind: "audio", name: id, clips, sends: {}, automation: [] })
const T = 1920
const lied = (...tracks: object[]) => ({
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], bpm: 120, chords: [], patterns: {}, master: {}, score: {}, lyrics: {}, tracks,
  sections: ["x", "y", "z"].map((id, n): Section => ({ id, name: id, kind: "verse", tick_start: n * T, tick_end: (n + 1) * T, lyrics_section: null })),
}) as unknown as Song
const clips = (s: Song, i = 0) => (s.tracks[i] as AudioTrack).clips
const midi = { id: "m", kind: "midi", parts: [{ id: "c7" }] }
const song = lied(spur("a", clip("c1", 2), clip("c2", 8)), midi, spur("b", clip("c3", 0)))
const dauer = () => 6
const passt = (s: Song) => { for (const t of s.tracks) if (t.kind === "audio") for (const c of t.clips) { expect(c.fade_in + c.fade_out).toBeLessThanOrEqual(lengthOf(c) + 1e-9); expect(c.src_end).toBeGreaterThan(c.src_start); expect(c.t_start).toBeGreaterThanOrEqual(0) } }

describe("Clips verschieben und kopieren", () => {
  it("nie vor 0, die Gruppe bleibt zusammen, Unberührtes bleibt dasselbe Objekt", () => {
    const s = moveClips(song, ["c1", "c2"], { seconds: -5 })
    expect(clips(s).map((c) => c.t_start)).toEqual([0, 6]); expect(s.tracks[1]).toBe(song.tracks[1]); expect(s.tracks[2]).toBe(song.tracks[2])
    expect(moveClips(song, ["c3"], { seconds: -1 })).toBe(song); expect(moveClips(song, ["weg"], { seconds: 1 })).toBe(song); expect(moveClips(song, ["c1"], { seconds: NaN })).toBe(song)
  })
  it("auf eine andere Audiospur, MIDI-Spuren zählen nicht", () => {
    const s = moveClips(song, ["c1"], { seconds: 1, tracks: 5 })
    expect([clips(s).map((c) => c.id), clips(s, 2).map((c) => [c.id, c.t_start])]).toEqual([["c2"], [["c3", 0], ["c1", 3]]])
    expect(moveClips(s, ["c1"], { seconds: 0, tracks: 1 })).toBe(s)
  })
  it("Kopien bekommen freie IDs, verdoppelt liegen sie direkt dahinter", () => {
    const s = doubleClips(song, ["c1", "c2"])
    expect(addedClips(song, s)).toEqual(["c8", "c9"]); expect(clips(s).slice(2).map((c) => c.t_start)).toEqual([12, 18]); expect(clips(s)[0]).toBe(clips(song)[0])
    expect(clips(copyClips(song, ["c1"], { seconds: 0, tracks: 1 }), 2)[1]).toMatchObject({ id: "c8", t_start: 2 }); expect(doubleClips(song, [])).toBe(song)
    expect(clips(deleteClips(song, ["c1", "c3"])).map((c) => c.id)).toEqual(["c2"]); expect(deleteClips(song, ["weg"])).toBe(song)
  })
})

describe("Kürzen und aufziehen", () => {
  it("vorn: Der Klang bleibt stehen, nie vor die Datei, nie vor 0", () => {
    expect(clips(trimStart(song, ["c1"], 1.5))[0]).toMatchObject({ t_start: 3.5, src_start: 2.5, src_end: 5 }); expect(clips(trimStart(song, ["c1"], -9))[0]).toMatchObject({ t_start: 1, src_start: 0 })
    expect(trimStart(song, ["c3"], -1)).toBe(song); expect(lengthOf(clips(trimStart(song, ["c1"], 99))[0])).toBeCloseTo(0.01)
  })
  it("hinten: höchstens bis zum Ende der Datei, ohne bekannte Länge gar nicht", () => {
    expect(clips(trimEnd(song, ["c1"], 9, dauer))[0].src_end).toBe(6); expect(trimEnd(song, ["c1"], 9, () => undefined)).toBe(song); expect(trimEnd(song, ["c1"], 9, () => 3)).toBe(song)
    expect(lengthOf(clips(trimEnd(song, ["c1"], -99, dauer, 0.5))[0])).toBeCloseTo(0.5)
  })
  it("Blenden passen immer hinein", () => {
    const s = lied(spur("a", clip("c1", 0, { fade_in: 2, fade_out: 2 })))
    const kurz = trimEnd(s, ["c1"], -1, dauer); passt(kurz); expect(clips(kurz)[0]).toMatchObject({ fade_in: 2, fade_out: 1 })
    expect(setFade(s, ["c1"], "fade_in", 9)).toBe(s); expect(clips(setFade(s, ["c1"], "fade_out", -1))[0].fade_out).toBe(0); expect(clips(setFade(song, ["c1"], "fade_out", 9))[0].fade_out).toBe(4)
  })
})

describe("Teilen und kleben", () => {
  it("geteilt und wieder geklebt ist der alte Clip", () => {
    const s = lied(spur("a", clip("c1", 2, { fade_in: 0.5, fade_out: 1, gain_db: -3 }))), geteilt = splitClips(s, ["c1"], 3.25)
    expect(clips(geteilt)).toEqual([{ ...clips(s)[0], src_end: 2.25, fade_out: 0 }, { ...clips(s)[0], id: "c2", t_start: 3.25, src_start: 2.25, fade_in: 0 }]); expect(glueClips(geteilt, ["c1", "c2"])).toEqual(s)
    const drei = splitClips(geteilt, ["c2"], 5); expect(glueClips(drei, ["c1", "c2", "c3"])).toEqual(s); expect(glueClips(drei, ["c1", "c3"])).toBe(drei)
  })
  it("am Rand oder daneben teilt nichts, in einer Blende endet sie am Schnitt", () => {
    for (const at of [1, 2, 2.005, 6, 7, NaN]) expect(splitClips(song, ["c1"], at)).toBe(song)
    const s = splitClips(lied(spur("a", clip("c1", 0, { fade_in: 2 }))), ["c1"], 1); passt(s); expect(clips(s).map((c) => c.fade_in)).toEqual([1, 0])
  })
  it("klebt nur, was wirklich nahtlos ist", () => {
    const a = clip("c1", 0)
    for (const b of [clip("c2", 4, { src_start: 5.1, src_end: 6 }), clip("c2", 4.1, { src_start: 5, src_end: 6 }), clip("c2", 4, { src_start: 5, src_end: 6, source_rel: "b.wav" }), clip("c2", 4, { src_start: 5, src_end: 6, gain_db: 1 })]) {
      const s = lied(spur("a", a, b)); expect(glueClips(s, ["c1", "c2"])).toBe(s)
    }
  })
})

it("Lautstärke in den Grenzen des Formats", () => {
  expect([99, -99, 1.234].map((db) => clips(setClipGain(song, ["c1"], db))[0].gain_db)).toEqual([24, -60, 1.2]); expect(setClipGain(song, ["c1"], 0)).toBe(song); expect(setClipGain(song, ["c1"], NaN)).toBe(song)
  expect(clips(stepClipGain(song, ["c1"], -1.5))[0].gain_db).toBe(-1.5)
})

describe("Überblenden", () => {
  const s = lied(spur("a", clip("c1", 0, { fade_in: 3.5 }), clip("c2", 3, { source_rel: "b.wav" }), clip("c3", 20)))
  it("beide Blenden sind so lang wie die Überlappung, auch wenn nur einer gewählt ist", () => {
    for (const ids of [["c1"], ["c2"], ["c1", "c2"]]) { const n = crossfadeClips(s, ids); passt(n); expect(clips(n).map((c) => [c.fade_in, c.fade_out])).toEqual([[3, 1], [1, 0], [0, 0]]); expect(crossfadeClips(n, ids)).toBe(n) }
    expect(crossfadeClips(s, ["c3"])).toBe(s); const innen = lied(spur("a", clip("c1", 0), clip("c2", 1, { src_end: 2 }))); expect(crossfadeClips(innen, ["c1"])).toBe(innen)
  })
  it("verschiedene Klänge blenden gebogen, derselbe gerade: zusammen immer gleich laut", () => {
    const [x, y] = [{ duration: 9 }, { duration: 9 }] as AudioBuffer[], stuecke = (k: Song) => clipPieces(clips(k), (q) => (q === "a.wav" ? x : y)).slice(0, 2)
    const mitte = (k: Song) => stuecke(k).map((p) => fadeAt(p.fade!, 3.5))
    const [a, b] = mitte(crossfadeClips(s, ["c1"])); expect(a * a + b * b).toBeCloseTo(1, 2)
    const gleich = crossfadeClips(lied(spur("a", clip("c1", 0), clip("c2", 3, { src_start: 4, src_end: 8 }))), ["c1"]); const [c, d] = mitte(gleich); expect(c + d).toBeCloseTo(1, 6)
  })
})

describe("Wiedergabe und Songablauf", () => {
  const buffer = { duration: 9 } as AudioBuffer, spielt = (s: Song) => clipPieces(clips(s), () => buffer)
  it("geteilte Clips spielen als ein Stück, andere Lautstärke geht weich über", () => {
    const s = lied(spur("a", clip("c1", 0, { fade_in: 1, fade_out: 1 }))), geteilt = splitClips(splitClips(s, ["c1"], 2), ["c2"], 3)
    expect(spielt(geteilt)).toEqual(spielt(s)); expect(spielt(setClipGain(geteilt, ["c2"], -6)).map((p) => !!p.soft)).toEqual([false, true, true])
  })
  it("Abschnitt verschieben und zurück: geteilte und überblendete Clips sind wieder die alten", () => {
    const s = crossfadeClips(splitClips(lied(spur("a", clip("c1", 0, { src_end: 4.5 }), clip("c2", 2.5, { source_rel: "b.wav", src_end: 4 }))), ["c1"], 1.25), ["c2"])
    const hin = moveSection(s, "z", 0); expect(clips(hin).length).toBeGreaterThan(3)
    const zurueck = clips(moveSection(hin, "z", 3 * T)).sort((a, b) => a.t_start - b.t_start), alt = [...clips(s)].sort((a, b) => a.t_start - b.t_start)
    expect(zurueck.length).toBe(alt.length); zurueck.forEach((c, i) => { expect(c.source_rel).toBe(alt[i].source_rel); for (const k of ["t_start", "src_start", "src_end", "fade_in", "fade_out"] as const) expect(c[k]).toBeCloseTo(alt[i][k], 6); expect(clipEnd(c)).toBeCloseTo(clipEnd(alt[i]), 6) })
  })
})

it("überblenden mit drei ineinander liegenden Clips: Eine Blende wird nie gekürzt, sonst spränge der Pegel", () => {
  const drei = lied(spur("a", clip("c1", 0), clip("c2", 3, { source_rel: "b.wav" }), clip("c3", 3.5, { source_rel: "c.wav", src_end: 5.5 })))
  const n = crossfadeClips(drei, ["c1", "c2", "c3"]); passt(n)
  expect(clips(n).map((c) => [c.fade_in, c.fade_out])).toEqual([[0, 1], [1, 0], [0, 0]])
  const platz = lied(spur("a", clip("c1", 0), clip("c2", 3, { source_rel: "b.wav" }), clip("c3", 6, { source_rel: "c.wav" })))
  expect(clips(crossfadeClips(platz, ["c1", "c2", "c3"])).map((c) => [c.fade_in, c.fade_out])).toEqual([[0, 1], [1, 1], [1, 0]])
})
