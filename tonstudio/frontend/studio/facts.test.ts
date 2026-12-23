import { describe, expect, it } from "vitest"
import type { MidiTrack, Song } from "../types"
import { midiFileName, noteCount, songSeconds } from "./facts"

const spur = (instrument: Partial<MidiTrack["instrument"]>, parts: [string, number, number][] = []) => ({
  kind: "midi", instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm", ...instrument },
  parts: parts.map(([pattern_id, tick_start, length]) => ({ pattern_id, tick_start, length })),
}) as unknown as MidiTrack

describe("Angaben zum Song", () => {
  it("zählt Noten je Pattern einmal und rechnet die Länge mit Tempowechseln", () => {
    const t = spur({}, [["a", 0, 960], ["a", 960, 960], ["b", 1920, 480], ["fehlt", 0, 1]])
    const song = {
      tempo_map: [{ tick: 0, bpm: 120 }, { tick: 1920, bpm: 60 }], tracks: [t],
      patterns: { a: { notes: [1, 2] }, b: { notes: [3] } },
    } as unknown as Song
    expect(noteCount(song.patterns, t)).toBe(3)
    expect(songSeconds(song)).toBe(3)
    expect(songSeconds({ ...song, tracks: [] })).toBe(0)
    // Von 120 auf 60 über vier Viertel, danach ein Viertel mit 60
    expect(songSeconds({ ...song, tempo_map: [{ tick: 0, bpm: 120, ramp: true }, { tick: 1920, bpm: 60 }] })).toBeCloseTo(4 * Math.LN2 + 1, 9)
  })
  it.each([
    [["Mein Lied"], "Mein Lied.mid"],
    [["Mein Lied", "Flöte 1"], "Mein Lied - Flöte 1.mid"],
    [["../../etc/pass:wd?"], "-..-etc-pass-wd-.mid"],
    [["  ...  ", ""], "Song - Spur.mid"],
    [["exe\u202edim.\n"], "exedim.mid"],
    [["😀".repeat(200)], `${"😀".repeat(80)}.mid`],
  ])("Dateiname zu %j", ([title, name], file) => {
    expect(midiFileName(title, name)).toBe(file)
  })
})
