import { describe, expect, it } from "vitest"
import type { Song } from "../types"
import { buildScene } from "../studio/timeline/scene"
import { songTracks } from "./songTracks"

const spur = (id: string, extra = {}) => ({ id, kind: "midi", name: id, color: null, gain_db: 0, pan: 0, mute: false, solo: false, transpose: 0, parts: [], instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false }, ...extra })
const lied = (mute: boolean, solo: boolean) => ({
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], sections: [], chords: [], patterns: {},
  tracks: [spur("a", { group: "g" }), spur("b", { group: "g", mute: true }), spur("c")], groups: [{ id: "g", name: "", color: null, mute, solo }],
}) as unknown as Song

describe("Gruppen im Klangmotor", () => {
  // Wiedergabe und Render bekommen ihre Spuren beide von songTracks
  it.each([[false, false, "ac"], [true, false, "c"], [false, true, "a"], [true, true, ""]])("stumm %s, solo %s: es klingt „%s“, die Zeitachse zeigt dasselbe", (mute, solo, klingt) => {
    const s = lied(mute, solo)
    expect(songTracks(s).filter((t) => !t.mute).map((t) => t.id).join("")).toBe(klingt)
    expect(buildScene(s).lanes.filter((l) => s.tracks.some((t) => t.id === l.id) && !l.quiet).map((l) => l.id).join("")).toBe(klingt)
  })
})
