// Werte des Inspektors. Verglichen wird, wo es klingt, mit `flattenSong`.
import { describe, expect, it } from "vitest"
import { flattenSong } from "../core/flatten"
import { failureText } from "../studio/failure"
import type { MidiTrack, Part, Pattern, Song, Track } from "../types"
import { partsInfo, renameParts, setDelay, setLength, setOffset, setStart, setTranspose, setVelocityOffset, stepLength, stepOffset } from "./inspect"
import { MAX_TICK } from "./limits"
import { isStatePart } from "./seamState"

const pat = (name: string, length = 1920): Pattern =>
  ({ name, kind: "notes", length, grid: { steps: 16, swing: 0 }, notes: [[0, 240, 60, 100], [960, 240, 64, 80]], events: [] })
const block = (id: string, pattern_id: string, tick_start: number, length = 1920, offset = 0, mute = false): Part => ({ id, pattern_id, tick_start, length, offset, mute })
const spur = (id: string, ...parts: Part[]) => ({ id, kind: "midi", name: id, transpose: 0, velocity_offset: 0, delay_ms: 0, mute: false, solo: false, parts }) as unknown as MidiTrack
const audio = { id: "x", kind: "audio", clips: [] } as unknown as Track
const lied = (): Song => ({
  title: "T", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [], chords: [], sections: [],
  patterns: { p: pat("P"), q: pat("Q", 960), s: { ...pat("", 1), notes: [], events: [[0, "cc", 7, 90]] } },
  tracks: [spur("a", block("state1", "s", 0, 1), block("b1", "p", 0), block("b2", "q", 1920, 960)), audio, spur("b", block("b3", "p", 3840, 1920, 480, true))],
}) as unknown as Song
const spurVon = (s: Song, i: number) => s.tracks[i] as MidiTrack
const teil = (s: Song, id: string) => s.tracks.flatMap((t) => (t.kind === "midi" ? t.parts : [])).find((p) => p.id === id)!
const an = (s: Song, i = 0) => flattenSong(s)[i].events.flatMap((e) => (e.type === "on" ? [[Math.round(e.time * 1000), e.pitch, e.velocity]] : []))
const alle = ["state1", "b1", "b2", "b3"]

describe("Spur", () => {
  it("Transponieren, Anschlag und Zeitversatz wirken auf jede Note, das Pattern bleibt dasselbe Objekt", () => {
    const s = lied(), n = setDelay(setVelocityOffset(setTranspose(s, "a", 12), "a", 40), "a", 25.04)
    expect(an(n)).toEqual([[25, 72, 127], [1025, 76, 120], [2025, 72, 127]])
    expect(spurVon(n, 0).delay_ms).toBe(25)
    expect(n.patterns).toBe(s.patterns)
    expect(n.tracks[2]).toBe(s.tracks[2])
  })
  it("hält die Grenzen des Song-Formats ein, rundet und kennt kein −0", () => {
    const s = lied()
    expect([-999, 999, 1.6].map((v) => spurVon(setTranspose(s, "a", v), 0).transpose)).toEqual([-127, 127, 2])
    expect([-999, 999].map((v) => spurVon(setVelocityOffset(s, "a", v), 0).velocity_offset)).toEqual([-127, 127])
    expect([-5000, 5000, 0.26].map((v) => spurVon(setDelay(s, "a", v), 0).delay_ms)).toEqual([-1000, 1000, 0.3])
    expect(setDelay(s, "a", -0.01)).toBe(s)
  })
  it("ohne Zahl, ohne Änderung, bei Audio oder unbekannter Spur kommt derselbe Song zurück", () => {
    const s = lied()
    expect([setTranspose(s, "a", NaN), setTranspose(s, "a", 0), setDelay(s, "a", Infinity), setVelocityOffset(s, "x", 5), setDelay(s, "fehlt", 5)].every((x) => x === s)).toBe(true)
  })
})

describe("Blöcke", () => {
  it("Anfang: Der früheste landet dort, die Abstände bleiben", () => {
    const n = setStart(lied(), ["b2", "b3"], 480)
    expect([teil(n, "b2").tick_start, teil(n, "b3").tick_start]).toEqual([480, 2400])
    expect(teil(setStart(lied(), ["b1"], MAX_TICK * 2), "b1").tick_start).toBe(MAX_TICK - 1920)
  })
  it("Länge: gilt für alle gleich, länger wiederholt sich", () => {
    const n = setLength(lied(), ["b1", "b2"], 3840)
    expect([teil(n, "b1").length, teil(n, "b2").length]).toEqual([3840, 3840])
    expect(an(setLength(lied(), ["b1"], 2880)).map((x) => x[0]).filter((ms) => ms === 2000)).toHaveLength(1)
    expect(teil(setLength(lied(), ["b1"], 0), "b1").length).toBe(1)
  })
  it("zählt Wirbel wie die Wiedergabe: Was sich eintippen lässt, lässt sich auch abspielen", () => {
    const mitWirbel = (r: number): Song => {
      const s = lied()
      return { ...s, patterns: { ...s.patterns, p: { ...s.patterns.p, notes: [[0, 240, 60, 100, { r, p: 0.1 }]] } } }
    }
    const lang = 100_000 * 1920
    const ohne = setLength(mitWirbel(1), ["b1"], lang)
    expect(flattenSong(ohne)[0].events.length).toBeGreaterThan(1000)
    expect(() => setLength(mitWirbel(8), ["b1"], lang)).toThrow()
    expect(() => flattenSong({ ...ohne, patterns: mitWirbel(8).patterns })).toThrow()
  })
  it("eine Länge, die niemand abspielen kann, wird verständlich abgelehnt", () => {
    const zuLang = () => setLength(lied(), ["b1"], MAX_TICK)
    expect(zuLang).toThrow()
    try { zuLang() } catch (e) { expect(failureText(e, "de", "")).toMatch(/Noten|Ereignisse/) }
  })
  it("schrittweise Länge hört beim Mindestmaß auf, Versatz läuft im Kreis", () => {
    expect(teil(stepLength(lied(), ["b2"], -5000, 480), "b2").length).toBe(480)
    expect(teil(stepOffset(lied(), ["b3"], -960), "b3").offset).toBe(1440)
    expect(teil(setOffset(lied(), ["b2"], 1000), "b2").offset).toBe(40)
    expect(an(setOffset(lied(), ["b1"], 960)).slice(0, 2)).toEqual([[0, 64, 80], [1000, 60, 100]])
  })
  it("Name steht am Pattern und gilt für alle Geister-Kopien", () => {
    const s = lied(), n = renameParts(s, ["b1"], "Neu")
    expect(partsInfo(n, new Set(["b3"]))!.name).toBe("Neu")
    expect(n.tracks).toBe(s.tracks)
    expect(renameParts(s, ["b1"], "P")).toBe(s)
    expect([...renameParts(s, ["b1"], "🎹".repeat(130)).patterns.p.name]).toHaveLength(120)
  })
  it("Stand-Blöcke bleiben unberührt und zählen nicht", () => {
    const s = lied()
    expect(isStatePart(s.patterns, teil(s, "state1"))).toBe(true)
    for (const n of [setLength(s, alle, 480), setOffset(s, alle, 240), stepOffset(s, alle, 240), setStart(s, alle, 960), stepLength(s, alle, 480, 480), renameParts(s, alle, "N")]) {
      expect(n).not.toBe(s)
      expect(teil(n, "state1")).toBe(teil(s, "state1"))
      expect(n.patterns.s).toBe(s.patterns.s)
    }
    expect(partsInfo(s, new Set(["state1"]))).toBeNull()
    expect(partsInfo(s, new Set(alle))!.ids).toEqual(["b1", "b2", "b3"])
  })
})

describe("Angaben für den Inspektor", () => {
  it("gleiche Werte stehen da, verschiedene sind null", () => {
    expect(partsInfo(lied(), new Set(["b1"]))).toEqual({ count: 1, ids: ["b1"], first: 0, sameStart: true, name: "P", length: 1920, offset: 0, mute: false, ghosts: 1, sharing: 2 })
    expect(partsInfo(lied(), new Set(["b1", "b2", "b3"]))).toEqual({ count: 3, ids: ["b1", "b2", "b3"], first: 0, sameStart: false, name: null, length: null, offset: null, mute: null, ghosts: 2, sharing: 2 })
    expect(partsInfo(lied(), new Set())).toBeNull()
  })
})
