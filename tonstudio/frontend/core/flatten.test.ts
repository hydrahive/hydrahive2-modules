import { describe, expect, it } from "vitest"
import type { MidiEvent, MidiTrack, Note, Part, Song } from "../types"
import { flattenSong } from "./flatten"

/** 120 BPM: 960 Ticks sind eine Sekunde. */
function song(notes: Note[], part: Partial<Part>, track: Partial<MidiTrack> = {}, length = 960, events: MidiEvent[] = []): Song {
  return {
    format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120,
    time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: null,
    chords: [], sections: [], patterns: { p: { name: "P", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events } },
    tracks: [{
      id: "t", name: "Spur", kind: "midi", role: "other", color: null, gain_db: 0, pan: 0, mute: false, solo: false,
      inserts: [], sends: {}, automation: [], transpose: 0, velocity_offset: 0, delay_ms: 0,
      instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
      parts: [{ id: "b", pattern_id: "p", tick_start: 0, length, offset: 0, mute: false, ...part }], ...track,
    }],
    master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
  }
}
/** [Anfang, Ende, Tonhöhe, Anschlag] in Ticks */
function notes(s: Song) {
  const open = new Map<number, [number, number]>()
  const out: number[][] = []
  for (const e of flattenSong(s)[0].events) {
    if (e.type === "on") open.set(e.pitch, [Math.round(e.time * 960), e.velocity])
    if (e.type === "off") {
      const [start, velocity] = open.get(e.pitch)!
      open.delete(e.pitch)
      out.push([start, Math.round(e.time * 960), e.pitch, velocity])
    }
  }
  expect(open.size).toBe(0)
  return out.sort((a, b) => a[0] - b[0] || a[2] - b[2])
}
const code = (run: () => unknown) => { try { run() } catch (e) { return (e as { code?: string }).code } return null }

describe("Song ausschreiben", () => {
  it("wiederholt das Pattern, wenn der Block länger ist, und schneidet am Blockende ab", () => {
    expect(notes(song([[0, 240, 60, 100], [480, 480, 62, 90]], { tick_start: 960, length: 2640 }))).toEqual([
      [960, 1200, 60, 100], [1440, 1920, 62, 90], [1920, 2160, 60, 100], [2400, 2880, 62, 90],
      [2880, 3120, 60, 100], [3360, 3600, 62, 90],
    ])
  })
  it("lässt eine Note über das Pattern-Ende klingen, aber nicht über das Blockende", () => {
    expect(notes(song([[720, 960, 60, 100]], { length: 1920 }))).toEqual([[720, 1680, 60, 100], [1680, 1920, 60, 100]])
  })
  it("beginnt mit Versatz mitten im Pattern, auch wenn er länger als das Pattern ist", () => {
    const pattern: Note[] = [[0, 240, 60, 100], [480, 240, 62, 100]]
    const expected = [[0, 240, 62, 100], [480, 720, 60, 100], [960, 1200, 62, 100]]
    expect(notes(song(pattern, { length: 1200, offset: 480 }))).toEqual(expected)
    expect(notes(song(pattern, { length: 1200, offset: 480 + 960 * 7 }))).toEqual(expected)
  })
  it("transponiert, begrenzt den Anschlag und lässt unspielbare Tonhöhen weg", () => {
    const track = { transpose: 12, velocity_offset: 40 }
    expect(notes(song([[0, 100, 60, 100], [200, 100, 120, 100]], {}, track))).toEqual([[0, 100, 72, 127]])
    expect(notes(song([[0, 100, 60, 10]], {}, { velocity_offset: -50 }))).toEqual([[0, 100, 60, 1]])
  })
  it("verschiebt um Millisekunden, aber nicht vor den Songanfang", () => {
    expect(notes(song([[0, 480, 60, 100]], {}, { delay_ms: 100 }))).toEqual([[96, 576, 60, 100]])
    expect(notes(song([[0, 480, 60, 100]], {}, { delay_ms: -100 }))).toEqual([[0, 384, 60, 100]])
  })
  it("trennt überlappende Noten derselben Tonhöhe", () => {
    expect(notes(song([[0, 600, 60, 100], [240, 240, 60, 80]], {}))).toEqual([[0, 240, 60, 100], [240, 480, 60, 80]])
    expect(notes(song([[0, 100, 60, 70], [0, 300, 60, 90]], {}))).toEqual([[0, 300, 60, 90]])
  })
  it("ordnet Gleichzeitiges: Ende, Regler in Pattern-Reihenfolge, Anfang", () => {
    const events: MidiEvent[] = [[480, "cc", 0, 8], [480, "program", 5]]
    const flat = flattenSong(song([[480, 100, 60, 100], [0, 480, 60, 100]], {}, {}, 960, events))[0].events
    expect(flat.map((e) => (e.type === "event" ? e.event[1] : e.type))).toEqual(["on", "off", "cc", "program", "on", "off"])
  })
  it("wendet die Zusätze der Noten an", () => {
    expect(notes(song([[0, 100, 60, 100, { p: 0 }], [480, 100, 62, 100, { p: 1 }]], {}))).toEqual([[480, 580, 62, 100]])
  })
  it("lässt stumme Blöcke und Audiospuren weg", () => {
    expect(notes(song([[0, 100, 60, 100]], { mute: true }))).toEqual([])
    const s = song([], {})
    s.tracks = [{ ...s.tracks[0], kind: "audio", clips: [] } as unknown as Song["tracks"][0]]
    expect(flattenSong(s)).toEqual([])
  })
  it("bricht bei zu vielen Ereignissen sofort ab statt einzufrieren", () => {
    const t0 = performance.now()
    expect(code(() => flattenSong(song([[0, 1, 60, 100]], { length: 1_000_000_000 }, {}, 1)))).toBe("too_many_events")
    expect(performance.now() - t0).toBeLessThan(100)
    // leeres Pattern: nichts zu tun, egal wie lang der Block ist
    expect(notes(song([], { length: 1_000_000_000 }, {}, 1))).toEqual([])
  })
  it("die Grenze gilt für alle Spuren zusammen", () => {
    const s = song([[0, 1, 60, 100]], { length: 9600 }, {}, 960)
    s.tracks.push({ ...s.tracks[0], id: "t2" })
    expect(flattenSong(s, 20)).toHaveLength(2)
    expect(code(() => flattenSong(s, 19))).toBe("too_many_events")
  })
})
