import { beforeEach, describe, expect, it, vi } from "vitest"

const { render } = vi.hoisted(() => ({ render: vi.fn() }))
vi.mock("./offline", () => ({ renderOffline: render }))

import type { MidiTrack, Song } from "../types"
import { changePad, clearPad, newPad, setPad } from "../edit/pads"
import { freezeTrack, frozenInputs, isCurrent } from "./freeze"
import { songTracks } from "./songTracks"

const spur = (id: string, extra = {}) => ({
  id, kind: "midi", name: id, color: null, gain_db: -9, pan: 0.5, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, frozen: true,
  instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false }, parts: [{ id: "b", pattern_id: "p", tick_start: 0, length: 960, offset: 0, mute: false }], ...extra,
})
const lied = (gruppe: object) => ({
  tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], sections: [], chords: [],
  patterns: { p: { grid: { steps: 16, swing: 0 }, name: "", kind: "notes", length: 960, notes: [[0, 480, 60, 90]], events: [] } },
  tracks: [spur("a", { group: "g" }), spur("b", { solo: true })], groups: [{ id: "g", name: "", color: null, mute: false, solo: false, ...gruppe }],
}) as unknown as Song

describe("Einfrieren", () => {
  beforeEach(() => { render.mockReset().mockRejectedValue(new Error("nur der Auftrag zählt")) })

  // Stumm und Solo wirken erst im Kanalzug. Steckten sie im Klang, bliebe die Spur danach für immer still.
  it.each([{ mute: true }, { solo: true }, {}])("rechnet auch in einer Gruppe mit %o den vollen Klang", async (gruppe) => {
    const song = lied(gruppe)
    await expect(freezeTrack(song, song.tracks[0] as MidiTrack, 44_100, vi.fn())).rejects.toThrow("nur der Auftrag")
    expect(songTracks(render.mock.calls[0][0])).toMatchObject([{ id: "a", mute: false, gainDb: 0, pan: 0 }])
  })

  it("rechnet die Spur mit ihren Samples", async () => {
    const song = setPad(lied({}), "a", 60, newPad("a.wav"))
    await expect(freezeTrack(song, song.tracks[0] as MidiTrack, 44_100, vi.fn())).rejects.toThrow("nur der Auftrag")
    expect(render.mock.calls[0][0].tracks[0].pads).toEqual({ 60: newPad("a.wav") })
  })

  it("jede geänderte Einstellung eines Samples macht den Klang ungültig, die einer anderen Spur nicht", () => {
    const song = setPad(lied({}), "a", 60, newPad("a.wav"))
    const spurA = song.tracks[0] as MidiTrack
    const klang = { trackId: "a", inputs: frozenInputs(song, spurA), delay: 0, pieces: [], bytes: 0 }
    expect([isCurrent(klang, song), isCurrent(klang, { ...song, title: "neu" }), isCurrent(klang, setPad(song, "b", 60, newPad("a.wav")))]).toEqual([true, true, true])
    for (const x of [{ source_rel: "b.wav" }, { start_s: 0.1 }, { end_s: 1 }, { tune: 1 }, { gain_db: 1 }, { pan: 1 }, { choke: 1 }]) {
      expect(isCurrent(klang, changePad(song, "a", 60, x)), JSON.stringify(x)).toBe(false)
    }
    expect(isCurrent(klang, clearPad(song, "a", 60))).toBe(false)
    expect(isCurrent(klang, setPad(song, "a", 61, newPad("a.wav")))).toBe(false)
  })
})
