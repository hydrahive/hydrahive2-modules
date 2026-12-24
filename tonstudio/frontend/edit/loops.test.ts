// Audio-Loops auf Plätzen: belegen, ändern, leeren und der Vorschlag für die Takte.
import { describe, expect, it } from "vitest"
import type { AudioLoop, AudioTrack, SlotName, Song } from "../types"
import { changeLoop, clearLoop, loopOn, newLoop, putLoop, suggestBars } from "./loops"

const lied = (bpm = 120, num = 4, den = 4) => ({
  patterns: {}, tempo_map: [{ tick: 0, bpm }], signature_map: [{ tick: 0, num, den }],
  tracks: [{ id: "a", kind: "audio", clips: [] }, { id: "t", kind: "midi", parts: [] }] }) as unknown as Song
const spur = (s: Song) => s.tracks[0] as AudioTrack
const loop = newLoop("x.wav", 4)

describe("Plätze", () => {
  it("belegen in der Reihenfolge A bis H, ändern, leeren; mit dem letzten verschwindet das Feld", () => {
    const s = lied(), n = putLoop(putLoop(s, "a", "C", loop), "a", "A", { ...loop, bars: 2 })
    expect([Object.keys(spur(n).slots!), n.tracks[1] === s.tracks[1], s.tracks[0]]).toEqual([["A", "C"], true, { id: "a", kind: "audio", clips: [] }])
    expect(loopOn(spur(changeLoop(n, "a", "C", { gain_db: -6 })), "C")).toEqual({ source_rel: "x.wav", start_s: 0, end_s: null, bars: 4, gain_db: -6 })
    expect("slots" in spur(clearLoop(clearLoop(n, "a", "A"), "a", "C"))).toBe(false)
  })
  it("Zahlen gelten gerundet und in den Grenzen", () => {
    expect(loopOn(spur(putLoop(lied(), "a", "A", { source_rel: "x", start_s: -1, end_s: 2.00049, bars: 999, gain_db: 99 })), "A")).toEqual({ source_rel: "x", start_s: 0, end_s: 2, bars: 256, gain_db: 24 })
  })
  it("ohne Wirkung derselbe Song", () => {
    const s = putLoop(lied(), "a", "A", loop), kaputt = (x: Partial<AudioLoop>) => putLoop(s, "a", "B", { ...loop, ...x })
    for (const n of [putLoop(s, "a", "A", { ...loop }), putLoop(s, "t", "A", loop), putLoop(s, "fehlt", "A", loop), putLoop(s, "a", "I" as SlotName, loop), kaputt({ source_rel: "" }),
      kaputt({ bars: NaN }), kaputt({ start_s: 2, end_s: 1 }), clearLoop(s, "a", "B"), clearLoop(s, "t", "A"), changeLoop(s, "a", "B", { bars: 2 })]) expect(n).toBe(s)
  })
})

it.each([[8, 120, 4], [6, 120, 3], [6.05, 120, 3], [7.4, 120, 4], [9.5, 120, 4], [2.1, 120, 1], [0.3, 120, 1], [16, 90, 6], [5.5, 120, 3], [1e6, 120, 256], [0, 120, 1], [NaN, 120, 1]])("%s s bei %s BPM: %s Takte", (sekunden, bpm, takte) => {
  expect(suggestBars(lied(bpm), sekunden)).toBe(takte)
})
it("der Vorschlag rechnet mit der Taktart", () => expect(suggestBars(lied(120, 3), 6)).toBe(4))
