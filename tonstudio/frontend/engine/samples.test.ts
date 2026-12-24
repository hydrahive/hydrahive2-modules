import { describe, expect, it, vi } from "vitest"
import { newPad } from "../edit/pads"
import type { MidiTrack, Song } from "../types"
import { EngineError } from "./errors"
import { MAX_SAMPLE_BYTES, SampleStore } from "./samples"

const lied = (...quellen: string[]) => ({ tracks: [{ id: "a", kind: "midi", pads: Object.fromEntries(quellen.map((q, i) => [36 + i, newPad(q)])) }] }) as unknown as Song
const klang = (length = 100) => ({ length, numberOfChannels: 1 }) as AudioBuffer
const pads = (s: Song) => Object.values((s.tracks[0] as MidiTrack).pads ?? {}).map((p) => p?.source_rel)
const code = (e: unknown) => (e instanceof EngineError ? e.code : e)

describe("Samples laden", () => {
  it("jede Datei einmal, auch bei mehreren Pads und Aufrufen; vorher klingt die Klangbank", async () => {
    const read = vi.fn(async (_: string) => new ArrayBuffer(8))
    const store = new SampleStore(read, async () => klang())
    const s = lied("k.wav", "k.wav", "s.wav")
    expect([pads(store.playable(s)), store.settled(s)]).toEqual([[], false])
    expect(await Promise.all([store.load(s), store.load(s)])).toEqual([null, null])
    expect([read.mock.calls.flat(), store.settled(s), store.playable(s) === s]).toEqual([["k.wav", "s.wav"], true, true])
  })
  it("fehlende, kaputte und zu große Datei: Meldung, die übrigen spielen", async () => {
    const store = new SampleStore(async (q) => {
      if (q === "weg") throw new Error("HTTP 404")
      return new ArrayBuffer(q === "gross" ? MAX_SAMPLE_BYTES + 1 : 8)
    }, async () => klang())
    expect(code(await store.load(lied("weg", "k.wav")))).toBe("sample_unavailable")
    expect(code(await store.load(lied("gross", "k.wav")))).toBe("sample_too_large")
    expect(pads(store.playable(lied("weg", "k.wav", "gross")))).toEqual(["k.wav"])
  })
  it("alle zusammen passen in die Grenze, was nicht mehr passt, bleibt draußen", async () => {
    const store = new SampleStore(async () => new ArrayBuffer(8), async () => klang(30 * 1024 * 1024))
    const s = lied("a", "b", "c")
    expect(code(await store.load(s))).toBe("sample_too_large")
    expect(pads(store.playable(s))).toEqual(["a", "b"])
    store.prune(lied("c")); store.retry()
    expect(await store.load(lied("c"))).toBeNull()
  })
  it("höchstens vier Dateien zugleich; ein Fehlschlag darf es beim nächsten Start noch einmal versuchen", async () => {
    let offen = 0, meist = 0, geht = false
    const store = new SampleStore(async () => {
      meist = Math.max(meist, ++offen)
      await new Promise((r) => setTimeout(r, 1))
      offen--
      if (!geht) throw new Error("offline")
      return new ArrayBuffer(8)
    }, async () => klang())
    const s = lied(..."abcdefghi")
    expect(code(await store.load(s))).toBe("sample_unavailable")
    geht = true
    expect(code(await store.load(s))).toBe("sample_unavailable")
    store.retry()
    expect([await store.load(s), meist]).toEqual([null, 4])
  })
})

it("missing nennt jede fehlende Datei von Clips und Pads einmal, mit ihren Spuren. Plätze zählen nicht", async () => {
  const store = new SampleStore(async (q) => { if (q !== "da.wav") throw new Error("404"); return new ArrayBuffer(8) }, async () => klang())
  const clip = (source_rel: string) => ({ source_rel }), pad = (q: string) => ({ 36: newPad(q) })
  const s = { tracks: [
    { id: "a", kind: "audio", clips: [clip("da.wav"), clip("weg.wav"), clip("weg.wav")], slots: { A: clip("platz.wav") } },
    { id: "m", kind: "midi", pads: pad("weg.wav") }, { id: "n", kind: "midi", pads: pad("auch.wav") }, { id: "o", kind: "midi" },
  ] } as unknown as Song
  const found = await store.missing(s)
  expect(found.map((x) => [x.source, x.trackIds, code(x.error)])).toEqual([["weg.wav", ["a", "m"], "sample_unavailable"], ["auch.wav", ["n"], "sample_unavailable"]])
  expect(await store.missing({ ...s, tracks: s.tracks.slice(3) })).toEqual([])
})
