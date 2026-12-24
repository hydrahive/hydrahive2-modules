import { describe, expect, it, vi } from "vitest"
import { setClipTempo, splitClips, trimEnd, trimStart } from "../edit/clips"
import type { AudioTrack, Clip, Song } from "../types"
import { EngineError } from "./errors"
import { SampleStore } from "./samples"
import type { Stretch } from "./stretches"

const MB = 2 ** 20
const clip = (id: string, more: Partial<Clip> = {}): Clip => ({ id, source_rel: "a.wav", t_start: 0, src_start: 0, src_end: 8, gain_db: 0, fade_in: 0, fade_out: 0, tempo: 2, ...more })
const lied = (...clips: Clip[]) => ({ tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [], patterns: {}, sections: [], chords: [], tracks: [{ id: "a", kind: "audio", clips }] }) as unknown as Song
const clips = (s: Song) => (s.tracks[0] as AudioTrack).clips
const klang = (duration: number, rate = 100) => ({ duration, length: duration * rate, sampleRate: rate, numberOfChannels: 1 }) as AudioBuffer
const code = (e: unknown) => (e instanceof EngineError ? e.code : e)
function vorrat(limit = 256 * MB, rate = 100) {
  const stretch = vi.fn<Stretch>(async (b, from, to, tempo) => klang((to - from) / tempo, b.sampleRate))
  return { stretch, store: new SampleStore(async (q) => { if (q === "weg") throw new Error("404"); return new ArrayBuffer(8) }, async () => klang(10, rate), limit, stretch) }
}
const klaenge = (store: SampleStore, s: Song) => clips(s).map(store.stretched(s))

describe("Gedehnte Klänge", () => {
  it("ohne eigenes Tempo wird nie gedehnt", async () => {
    const { store, stretch } = vorrat(), s = lied(clip("c", { tempo: undefined }))
    expect(await store.load(s)).toBeNull(); expect(stretch).not.toHaveBeenCalled(); expect(await store.missing(s)).toEqual([])
  })
  it("einmal gerechnet, Teilen und Kürzen nehmen denselben Klang", async () => {
    const { store, stretch } = vorrat(), s = lied(clip("c")), dateien = vi.fn()
    expect(klaenge(store, s)).toEqual([undefined]); expect(store.settled(s)).toBe(false)
    expect(await store.load(s, dateien)).toBeNull(); expect(dateien).toHaveBeenCalledOnce(); expect(store.settled(s)).toBe(true)
    const [ganz] = klaenge(store, s), geteilt = splitClips(s, ["c"], 1.5), kurz = trimEnd(trimStart(s, ["c"], 1), ["c"], -1, () => 10)
    for (const x of [geteilt, kurz, s]) { store.prune(x); expect(store.settled(x)).toBe(true); await store.load(x); for (const k of klaenge(store, x)) expect(k).toBe(ganz) }
    expect(stretch.mock.calls.map((c) => c.slice(1))).toEqual([[0, 8, 2]])
  })
  it("länger gezogen spielt der alte weiter, bis der neue fertig ist, danach wird er frei", async () => {
    const { store, stretch } = vorrat(), s = splitClips(lied(clip("c")), ["c"], 2); await store.load(s)
    const [alt] = klaenge(store, s), lang = trimEnd(s, [clips(s)[1].id], 1, () => 10); store.prune(lang)
    expect(klaenge(store, lang)).toEqual([alt, undefined]); await store.load(lang)
    const [a, b] = klaenge(store, lang); expect(a).toBe(b); expect(a).not.toBe(alt); expect(stretch).toHaveBeenCalledTimes(2)
    store.prune(lang); store.prune(s); expect(klaenge(store, s)[0]).toBe(a)
  })
  it("anderes Tempo rechnet neu, ohne Tempo wird alles frei", async () => {
    const { store, stretch } = vorrat(), s = lied(clip("c")), t = setClipTempo(s, ["c"], 0.5); await store.load(s); store.prune(t); await store.load(t)
    expect(klaenge(store, t)[0]?.buffer.duration).toBe(16); store.prune(setClipTempo(t, ["c"], 1)); expect(klaenge(store, t)).toEqual([undefined]); expect(stretch).toHaveBeenCalledTimes(2)
  })
  it("zählt in die gemeinsame Grenze: Was nicht passt, wird gar nicht erst gerechnet", async () => {
    const { store, stretch } = vorrat(100 * MB, MB), s = lied(clip("c", { tempo: 0.5 }))          // Datei 40 MB, gedehnt 64 MB
    expect(code(await store.load(s))).toBe("sample_too_large"); expect(stretch).not.toHaveBeenCalled(); expect((await store.missing(s)).map((m) => [m.source, code(m.error)])).toEqual([["a.wav", "sample_too_large"]])
  })
  it("zu groß gilt nur für diesen Ausschnitt: Gekürzt wird neu gerechnet, unverändert nicht", async () => {
    const { store, stretch } = vorrat(100 * MB, MB), s = lied(clip("c", { tempo: 0.5 })); await store.load(s); expect(store.settled(s)).toBe(true)
    const kurz = trimEnd(s, ["c"], -8, () => 10); store.prune(kurz); expect(store.settled(kurz)).toBe(false)
    expect(await store.load(kurz)).toBeNull(); expect(stretch).toHaveBeenCalledOnce(); expect(klaenge(store, kurz)[0]?.buffer.duration).toBe(8)
  })
  it("Export: übernimmt Fertiges, wartet sonst und nennt, was fehlt", async () => {
    const { store, stretch } = vorrat(), s = lied(clip("c")); await store.load(s)
    const eigen = store.fork(s); store.prune(lied()); expect(await eigen.missing(s)).toEqual([]); expect(stretch).toHaveBeenCalledTimes(1)
    expect(await store.fork(s, async () => klang(10, 50)).missing(s)).toEqual([]); expect(stretch).toHaveBeenCalledTimes(2)
    expect((await store.missing(lied(clip("c", { source_rel: "weg" })))).map((m) => code(m.error))).toEqual(["sample_unavailable"])
  })
  it("ohne Bibliothek bleibt der Clip still und gilt als fehlend, der nächste Versuch darf wieder", async () => {
    const store = new SampleStore(async () => new ArrayBuffer(8), async () => klang(10)), s = lied(clip("c"))
    expect(code(await store.load(s))).toBe("stretch_unavailable"); expect((await store.missing(s)).map((m) => code(m.error))).toEqual(["stretch_unavailable"])
    expect(store.settled(s)).toBe(true); store.retry(); expect(store.settled(s)).toBe(false)
  })
})
