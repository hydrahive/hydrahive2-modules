// Song als MIDI-Datei (B2, B8). Der Import ist die Gegenprobe: Was wir schreiben, muss er wieder genauso lesen.
import { describe, expect, it } from "vitest"
import type { MidiEvent, MidiTrack, Note, Part, SongDraft, TempoPoint } from "../types"
import { tempoClock } from "../core/time"
import { songToMidi } from "./fromSong"
import { readMidi } from "./read"
import { cc, meta, note, off, on, program, smf, takt, tempo, text, textLatin1, track } from "./testfile"
import { midiToSong } from "./toSong"

const lesen = async (data: ArrayBuffer) => midiToSong(await readMidi(data, "Lied.mid"))
/** Import → Export → Import: der ganze Song muss gleich sein, nicht nur die Noten. */
async function rundreise(data: ArrayBuffer): Promise<SongDraft> {
  const erst = await lesen(data)
  const zweit = await lesen(songToMidi(erst.song))
  expect(zweit.song).toEqual(erst.song)
  expect(zweit.report).toEqual({ ...erst.report, omitted: {}, changed: {} })
  return zweit.song
}

/** Song aus Spuren mit je einem Pattern; 120 BPM, 4/4 */
type Spur = Partial<MidiTrack> & { notes?: Note[]; events?: MidiEvent[]; length?: number; part?: Partial<Part> }
function song(spuren: Spur[], more: Partial<SongDraft> = {}): SongDraft {
  const patterns: SongDraft["patterns"] = {}
  const tracks = spuren.map(({ notes = [], events = [], length = 1920, part, ...rest }, i): MidiTrack => {
    patterns[`p${i}`] = { name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events }
    return {
      id: `t${i}`, name: `Spur ${i}`, kind: "midi", role: "other", color: null, gain_db: 0, pan: 0, mute: false, solo: false,
      inserts: [], sends: {}, automation: [], transpose: 0, velocity_offset: 0, delay_ms: 0,
      instrument: { soundfont: "builtin", bank: 0, program: 0, drums: false, drum_map: "gm" },
      parts: [{ id: `b${i}`, pattern_id: `p${i}`, tick_start: 0, length, offset: 0, mute: false, ...part }], ...rest,
    }
  })
  return {
    title: "Lied", ppq: 480, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }],
    signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [], patterns, tracks,
    master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, ...more,
  }
}
const spur = (s: SongDraft, i = 0) => {
  const t = s.tracks[i] as MidiTrack
  return { ...t, ...s.patterns[t.parts[0].pattern_id], name: t.name }
}
const hin = async (s: SongDraft, opts?: Parameters<typeof songToMidi>[1]) => (await lesen(songToMidi(s, opts))).song

describe("Import → Export → Import", () => {
  const typ1 = (ppq: number) => {
    const t = (viertel: number) => viertel * ppq
    return smf(1, ppq, [
      track([text(0, 3, "Rundreise ♫"), textLatin1(0, 2, "© 2026 Müller"), text(0, 2, "Alle Rechte bei mir"), tempo(0, 483_871),
        tempo(t(4), 600_001), tempo(t(9), 1_234_567), takt(0, 4, 2), takt(t(8), 6, 3), takt(t(11), 3, 2), meta(0, 0x59, [0xfd, 1]),
        text(0, 6, "Strophe"), text(t(8), 6, "Refrain"), text(t(1), 5, "Grü"), text(t(1.5), 5, "ße\r"), text(t(2), 7, "Vorhang")]),
      track([text(0, 3, "Flöte"), cc(0, 0, 0, 8), cc(0, 0, 32, 3), program(0, 0, 73), cc(0, 0, 7, 90), cc(0, 0, 101, 0), cc(0, 0, 100, 0),
        cc(0, 0, 6, 12), [t(0.5), 0xe0, 5, 70], [t(0.5), 0xd0, 33], ...note(0, t(1), 0, 72, 101), ...note(t(1), t(0.25), 0, 74, 1),
        ...note(t(1.25), t(9), 0, 76, 127), cc(t(2), 0, 0, 1), program(t(2), 0, 75), cc(t(3), 0, 64, 127), cc(t(3), 0, 64, 0)]),
      track([text(0, 3, "Beat"), program(0, 9, 8), ...note(0, t(0.125), 9, 36), ...note(t(10), t(0.125), 9, 38)]),
    ])
  }

  it.each([96, 384, 480, 960])("Typ 1 mit Auflösung %i", async (ppq) => {
    const s = await rundreise(typ1(ppq))
    expect(spur(s).notes).toEqual([[0, 480, 72, 101], [480, 120, 74, 1], [600, 4320, 76, 127]])
    expect(spur(s).instrument).toMatchObject({ program: 73, bank: 8 + 3 * 128 })
    expect(spur(s).events).toContainEqual([240, "bend", 5 + 70 * 128])
    expect(s.tempo_map).toHaveLength(3)
    expect(s.signature_map).toHaveLength(3)
    expect(s).toMatchObject({ title: "Rundreise ♫", key: "C minor", score: { copyright: "© 2026 Müller\nAlle Rechte bei mir" } })
  })

  it("krumme Auflösung: einmal gerundet, danach unverändert", async () => {
    const data = smf(1, 1000, [track([...note(1, 334, 0, 60), ...note(777, 1, 0, 62)])])
    expect((await lesen(data)).report.changed).toEqual({ rounded: 2 })
    await rundreise(data)
  })

  it("Typ 0", async () => {
    const s = await rundreise(smf(0, 480, [track([text(0, 3, "Alles in einem"), program(0, 0, 4), program(0, 1, 33),
      ...note(0, 100, 0, 60), ...note(0, 100, 1, 40), ...note(0, 100, 9, 36)])]))
    expect(s.tracks).toHaveLength(3)
  })

  it(".kar mit Silben", async () => {
    const s = await rundreise(smf(1, 96, [track([text(0, 1, "@KMIDI KARAOKE FILE"), text(0, 1, "@TMein Titel")]),
      track([text(0, 3, "Words"), text(0, 1, "@LGERM"), text(96, 1, "\\Hal"), text(144, 1, "lo ")]), track(note(96, 48, 3, 60))]))
    expect(s.title).toBe("Mein Titel")
    expect(s.score.texts).toContainEqual([480, "text", "\\Hal"])
  })

  it("zwei Ports und geteilter Kanal mit Reglern", async () => {
    await rundreise(smf(1, 480, [track([meta(0, 0x21, [0]), program(0, 0, 1), cc(5, 0, 7, 50), ...note(0, 9, 0, 60)]),
      track([meta(0, 0x21, [1]), program(0, 0, 2), ...note(0, 9, 0, 60)]), track([meta(0, 0x21, [0]), ...note(0, 9, 0, 67)])]))
  })

  it("überlappende gleiche Tonhöhen in 150 zufälligen Dateien", async () => {
    let seed = 1
    const zufall = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let i = 0; i < 150; i++) {
      const ev = Array.from({ length: 60 }, () => {
        const [tick, ch, pitch] = [zufall(300), zufall(2) * 9, 60 + zufall(3)]
        return zufall(2) ? on(tick, ch, pitch, 1 + zufall(127)) : off(tick, ch, pitch)
      })
      const { song: erst } = await lesen(smf(1, 480, [track([on(0, 0, 60), ...ev], 400)]))
      expect(await hin(erst), `Datei ${i}`).toEqual(erst)
    }
  })
})

describe("Urheberhinweis und Texte (B8)", () => {
  it("stehen im Song und als UTF-8 in der Datei, auch im Ausschnitt einer einzelnen Spur", async () => {
    const hinweis = "© 2026 Jürgen\nVerlag Ö"
    const s = song([{ notes: [[0, 9, 60, 100]] }, { notes: [[960, 9, 60, 100]] }], { score: { ref: null, copyright: hinweis } })
    for (const opts of [undefined, { trackIds: ["t1"], from: 480, to: 1920 }]) {
      const data = songToMidi(s, opts)
      const first = (await readMidi(data, "")).tracks[0][0]
      expect(first).toMatchObject({ ticks: 0, statusByte: 2 })
      expect(new TextDecoder("utf-8", { fatal: true }).decode(first.data)).toBe(hinweis)
      const wieder = await lesen(data)
      expect(wieder.song.score.copyright).toBe(hinweis)
      expect(wieder.report.copyright).toBe(hinweis)
    }
  })
})

describe("Song ausschreiben", () => {
  it("Wiederholung, Versatz, Transponieren und Anschlag sind eingerechnet, stumme Blöcke fehlen", async () => {
    const r = await hin(song([
      { notes: [[0, 240, 60, 100], [480, 960, 62, 120]], length: 960, part: { tick_start: 480, length: 1200, offset: 480 },
        transpose: 12, velocity_offset: 10, mute: true },
      { notes: [[0, 240, 50, 100]], part: { mute: true } },
    ]))
    expect(r.tracks).toHaveLength(1)
    expect(spur(r).notes).toEqual([[480, 960, 74, 127], [960, 240, 72, 110], [1440, 240, 74, 127]])
  })

  it("rechnet den Zeitversatz mit dem Tempo an der Stelle um", async () => {
    const notes: Note[] = [[0, 480, 60, 100], [1920, 480, 60, 100]]
    const tempo_map = [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 60 }]       // 100 ms sind 96, danach 48 Ticks
    const mit = async (delay_ms: number) =>
      spur(await hin(song([{ notes, delay_ms, length: 3840, events: [[1920, "cc", 7, 9]] }], { tempo_map })))
    expect(await mit(100)).toMatchObject({ notes: [[96, 480, 60, 100], [1968, 480, 60, 100]], events: [[1968, "cc", 7, 9]] })
    expect((await mit(-100)).notes).toEqual([[0, 384, 60, 100], [1872, 480, 60, 100]])
  })

  it("liegt eine Note ganz in einer gleichen, tauschen beide ihr Ende (mehr gibt MIDI nicht her)", async () => {
    const s = song([{ notes: [[0, 400, 60, 90], [100, 100, 60, 80], [0, 400, 64, 70], [0, 200, 64, 60]] }])
    // Bei gleichem Anfang (Tonhöhe 64) geht nichts verloren
    expect(spur(await hin(s)).notes).toEqual([[0, 200, 60, 90], [0, 200, 64, 60], [0, 400, 64, 70], [100, 300, 60, 80]])
  })

  it("20 Melodien und 3 Schlagzeuge bekommen eigene Kanäle auf mehreren Ports", async () => {
    const klang = (drums: boolean, nr: number) => ({ soundfont: "builtin", bank: 0, program: nr, drums, drum_map: "gm" })
    const r = await hin(song(Array.from({ length: 23 }, (_, i): Spur => ({
      notes: [[0, 100, 40 + i, 100]], events: [[0, "cc", 7, i]], instrument: klang(i % 8 === 1, i),
    }))))
    expect(r.tracks).toHaveLength(23)
    r.tracks.forEach((_, i) => {
      expect(spur(r, i)).toMatchObject({ name: `Spur ${i}`, notes: [[0, 100, 40 + i, 100]], events: [[0, "cc", 7, i]], instrument: klang(i % 8 === 1, i) })
    })
  })

  it("schreibt nur die gewählten Spuren und lässt Audiospuren weg", async () => {
    const s = song([{ notes: [[0, 9, 60, 100]] }, { notes: [[0, 9, 61, 100]] }, { notes: [[0, 9, 62, 100]] }])
    s.tracks[2] = { ...s.tracks[2], kind: "audio", clips: [] } as unknown as SongDraft["tracks"][0]
    expect((await hin(s)).tracks.map((t) => t.name)).toEqual(["Spur 0", "Spur 1"])
    expect((await hin(s, { trackIds: ["t1", "t2"] })).tracks.map((t) => t.name)).toEqual(["Spur 1"])
  })

  it("Pausen über der Grenze einer MIDI-Zeitangabe und ein Tempo unter 3,6 BPM", async () => {
    const r = await hin(song([{ notes: [[900_000_000, 480, 60, 100]], length: 900_001_920 }], { tempo_map: [{ tick: 0, bpm: 1 }] }))
    expect(spur(r).notes).toEqual([[900_000_000, 480, 60, 100]])
    expect(r.tempo_map[0].bpm).toBeCloseTo(3.576, 3)
  })

  it("bricht bei zu vielen Ereignissen ab statt einzufrieren", () => {
    const s = song([{ notes: [[0, 1, 60, 100]], length: 1, part: { length: 1_000_000_000 } }])
    expect(() => songToMidi(s)).toThrow(expect.objectContaining({ code: "too_many_events" }))
  })
})

describe("Ausschnitt", () => {
  const abschnitte: [string, number, number][] = [["A", 0, 500], ["B", 500, 1440], ["C", 1440, 1920], ["D", 1920, 3840]]
  const s = () => song([{
    notes: [[0, 480, 60, 100], [900, 480, 61, 100], [960, 480, 62, 100], [1800, 480, 63, 100], [2000, 100, 64, 100]], length: 3840,
    instrument: { soundfont: "builtin", bank: 1, program: 5, drums: false, drum_map: "gm" },
    events: [[0, "cc", 7, 50], [100, "cc", 7, 60], [100, "cc", 0, 9], [100, "program", 20], [200, "bend", 100], [300, "cc", 0, 2],
      [1000, "program", 30], [1920, "cc", 7, 1]],
  }], {
    tempo_map: [{ tick: 0, bpm: 120 }, { tick: 480, bpm: 90 }, { tick: 1200, bpm: 100 }, { tick: 1920, bpm: 60 }],
    signature_map: [{ tick: 0, num: 3, den: 4 }, { tick: 1440, num: 6, den: 8 }],
    sections: abschnitte.map(([name, tick_start, tick_end], i) =>
      ({ id: `s${i}`, name, kind: "other", tick_start, tick_end, lyrics_section: null })),
    score: { ref: null, texts: [[0, "lyric", "vor"], [960, "lyric", "an"], [1920, "lyric", "nach"]] },
  })

  it("beginnt bei Tick 0 mit dem Stand an dieser Stelle und endet am Ende", async () => {
    const r = await hin(s(), { from: 960, to: 1920 })
    expect(spur(r).notes).toEqual([[0, 480, 62, 100], [840, 120, 63, 100]])
    expect(spur(r).instrument).toMatchObject({ program: 20, bank: 9 })
    expect(spur(r).events).toEqual([[0, "cc", 7, 60], [0, "bend", 100], [0, "cc", 0, 2], [40, "program", 30]])
    expect(r.tempo_map).toEqual([{ tick: 0, bpm: 90 }, { tick: 240, bpm: 100 }])
    expect(r.signature_map).toEqual([{ tick: 0, num: 3, den: 4 }, { tick: 480, num: 6, den: 8 }])
    expect(r.sections.map((x) => [x.name, x.tick_start])).toEqual([["B", 0], ["C", 480]])
    expect(r.score.texts).toEqual([[0, "lyric", "an"]])
  })

  it("die Datei ist genau so lang wie der Ausschnitt", async () => {
    const file = await readMidi(songToMidi(s(), { from: 960, to: 1920 }), "")
    expect(file).toMatchObject({ format: 1, division: 480 })
    for (const events of file.tracks) expect(events.at(-1)).toMatchObject({ ticks: 960, statusByte: 0x2f })
  })
})

describe("Tempo-Rampe: MIDI bekommt feine Stufen", () => {
  const karte = (a: number, b: number, len: number, vor = 960): TempoPoint[] =>
    [{ tick: 0, bpm: 110 }, { tick: vor, bpm: a, ramp: true }, { tick: vor + len, bpm: b }]
  const noten = (bis: number): Note[] => Array.from({ length: 64 }, (_, i) => [Math.round((bis * i) / 64), 20, 40 + i, 1 + i])
  const mit = (tempo_map: TempoPoint[], bis: number) =>
    song([{ notes: noten(bis), length: bis, events: [[7, "cc", 7, 90], [bis - 9, "bend", 1234]] }], { tempo_map, bpm: tempo_map[0].bpm })
  /** Größte Abweichung in ms über die ganze Rampe und dahinter, jeden Tick geprüft */
  const abweichung = (soll: TempoPoint[], ist: TempoPoint[], von: number, bis: number, step = 1) => {
    const [a, b] = [tempoClock(soll), tempoClock(ist)]
    let max = 0
    for (let t = von; t <= bis; t += step) max = Math.max(max, Math.abs(b.toSeconds(t) - a.toSeconds(t)) * 1000)
    return max
  }

  it.each([[60, 180, 3840], [180, 60, 3840], [120, 118, 1920], [100, 100.001, 7680], [40, 240, 480], [30, 400, 76_800], [90, 140, 480 * 400]])(
    "von %d auf %d BPM über %d Ticks: höchstens 0,2 ms daneben, Noten gleich", async (a, b, len) => {
      const map = karte(a, b, len), s = mit(map, 960 + len + 1920)
      const r = await hin(s)
      const max = abweichung(map, r.tempo_map, 0, 960 + len + 1920)
      expect(max).toBeLessThan(0.2)
      expect(r.tempo_map.some((p) => p.ramp)).toBe(false)
      expect(spur(r).notes).toEqual(s.patterns.p0.notes)
      expect(spur(r).events).toEqual(s.patterns.p0.events)
    })
  it("Import → Export → Import: Aus der Rampe werden einmal Stufen, danach bleibt alles gleich", async () => {
    const s = await rundreise(songToMidi(mit([...karte(60, 180, 3840), { tick: 9600, bpm: 97.5, ramp: true }], 11_520)))
    expect(s.tempo_map.at(-1)).toEqual({ tick: 9600, bpm: 97.5 })
    expect(s.tempo_map.length).toBeGreaterThan(20)
  })
  it("ein Ausschnitt mitten aus der Rampe hat dort ihr Tempo", async () => {
    const map = karte(60, 180, 3840)
    const r = await hin(mit(map, 7680), { from: 1920, to: 3840 })
    const [ganz, teil] = [tempoClock(map), tempoClock(r.tempo_map)]
    for (let t = 0; t <= 1920; t += 10) expect(Math.abs(teil.toSeconds(t) - ganz.toSeconds(1920 + t) + ganz.toSeconds(1920))).toBeLessThan(2e-4)
  })
  it("schreibt nie mehr Stufen, als ein Song fasst, auch bei vielen oder riesigen Rampen", async () => {
    const viele = Array.from({ length: 15_000 }, (_, i): TempoPoint => ({ tick: i * 960, bpm: i % 2 ? 60 : 180, ramp: true }))
    for (const map of [viele, karte(4, 400, 900_000_000)]) {
      const r = await hin(mit(map, 1920))
      expect(r.tempo_map.length).toBeLessThanOrEqual(20_000)
      expect(r.tempo_map.length).toBeGreaterThan(14_999)
    }
  })
  it("Grenzen von MIDI: unter 3,58 BPM fehlt Zeit, bis 400 BPM meldet der Import nichts", async () => {
    const { song: r, report } = await lesen(songToMidi(mit(karte(1, 400, 1920), 4800)))
    expect(report.changed).toEqual({})
    expect(Math.max(...r.tempo_map.map((p) => p.bpm))).toBeLessThanOrEqual(400)
    expect(r.tempo_map.every((p) => p.bpm >= 3.576)).toBe(true)
  })
})
