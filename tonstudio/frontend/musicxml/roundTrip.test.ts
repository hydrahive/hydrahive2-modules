// Hin und zurück: Was das Studio als MusicXML sichert, liest es wieder gleich ein. Dazu beschädigte und sehr große Dateien.
import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import { songToScore } from "../score/songScore"
import type { MidiTrack, Note, Song, SongDraft } from "../types"
import { MusicXmlError } from "./errors"
import { readMusicXml } from "./importMusicXml"
import { musicXmlToSong } from "./toSong"
import { readXml } from "./xmlRead"

const TONALITIES = ["C major", "Eb major", "F# minor", "C# major", "Cb major", "A minor"]
const SIGNATURES = [[4, 4], [3, 4], [6, 8], [5, 4], [7, 8]]
const BARS = 6

/** Zufallssong auf einem Raster, ohne die zwölf tiefsten Töne, die das Format nicht kennt. Jede Tonhöhe erklingt höchstens einmal zugleich, wie auf dem Blatt. `dense`: mehr Stimmen, als ein System fasst */
function randomSong(seed: number, count = 60, dense = false): Song {
  const r = seededRandom(seed), whole = (n: number) => Math.floor(r() * n), step = [120, 240, 160, 60][seed % 4]
  const triplets = step === 160, map = (triplets ? [SIGNATURES[seed % 3 ? 0 : 1], SIGNATURES[3]] : [SIGNATURES[seed % 5], SIGNATURES[(seed + 2) % 5]]).map(([num, den]) => ({ num, den, bar: (num * 1920) / den })), turn = map[0].bar * 3, length = turn + map[1].bar * (BARS - 3)
  const notes = (low: number, high: number): Note[] => {
    const free = new Map<number, number>(), out: Note[] = []
    for (const tick of Array.from({ length: count }, () => whole(length / step) * step).sort((a, b) => a - b)) {
      const pitch = low + whole(high - low), to = Math.min(length, tick + step * (1 + whole(12)))
      if ((free.get(pitch) ?? 0) > tick || out.some((n) => n[0] === tick && n[2] === pitch)) continue
      free.set(pitch, to); out.push([tick, to - tick, pitch, 90])
    }
    return out.sort((a, b) => a[0] - b[0] || a[2] - b[2])
  }
  /** Eine Stimme: Töne und Zweiklänge nacheinander, dazwischen Pausen, gern über Taktstriche hinweg */
  const line = (low: number, high: number): Note[] => {
    const out: Note[] = []
    for (let tick = step * whole(5); tick < length;) {
      const to = Math.min(length, tick + step * (1 + whole(14))), pitch = low + whole(high - low - 4)
      out.push([tick, to - tick, pitch, 90])
      if (r() < 0.3) out.push([tick, to - tick, pitch + 3, 90])
      tick = to + (r() < 0.4 ? step * whole(6) : 0)
    }
    return out
  }
  const track = (id: string, program: number, bank: number, drums = false) => ({
    id, kind: "midi", name: `Spur ${id} & <${seed}>`, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank, program, drums, drum_map: "gm" },
    parts: [{ id: `b${id}`, pattern_id: id, tick_start: 0, length, offset: 0, mute: false }],
  }) as unknown as MidiTrack
  const pattern = (list: Note[]) => ({ name: "", kind: "notes", length, grid: { steps: 16, swing: 0 }, notes: list, events: [] })
  return {
    id: "s", title: `Probe ${seed}`, key: TONALITIES[seed % 6], tracks: [track("a", 40, 128), track("b", 0, 8), track("d", 0, 0, true)], patterns: { a: pattern(dense ? notes(13, 128) : line(13, 128)), b: pattern(dense ? notes(30, 90) : [...line(36, 48), ...line(72, 84)].sort((x, y) => x[0] - y[0] || x[2] - y[2])), d: pattern(notes(27, 88)) },
    tempo_map: [{ tick: 0, bpm: 97.5 }, { tick: turn, bpm: 140 }], signature_map: [{ tick: 0, num: map[0].num, den: map[0].den }, { tick: turn, num: map[1].num, den: map[1].den }].filter((x, i, l) => i === 0 || x.num !== l[0].num || x.den !== l[0].den),
    chords: [{ tick: 0, name: "Am7" }, { tick: 480, name: "N.C." }, { tick: turn, name: "F#dim/C" }], sections: [{ id: "x", name: "Strophe", kind: "verse", tick_start: 0, tick_end: turn, lyrics_section: null }, { id: "y", name: "Refrain", kind: "chorus", tick_start: turn, tick_end: length, lyrics_section: null }], score: { texts: [] },
  } as unknown as Song
}
const fileOf = (song: Song) => songToScore(song, { trackId: null, grid: null })!.file({ software: "Probe", date: "2026-12-25", drumName: (p) => `Klang ${p}` })
const sorted = (notes: readonly Note[]) => notes.map(([at, length, pitch]) => [at, length, pitch]).sort((a, b) => a[0] - b[0] || a[2] - b[2])
const facts = ({ title, key: tonality, tempo_map, signature_map, chords, sections, tracks }: SongDraft | Song) => ({
  title, tonality, tempo_map, signature_map, chords, sections: sections.map((s) => [s.name, s.tick_start, s.tick_end]), tracks: tracks.map((t) => t.kind === "midi" && [t.name, t.instrument.program, t.instrument.bank, t.instrument.drums]),
})

describe("Hin und zurück", () => {
  for (const from of [0, 15, 30, 45]) it(`Zufallssongs ab ${from}: Töne, Anfänge, Längen, Takte, Tempo, Tonart, Akkorde, Abschnitte, Klänge`, () => {
    for (let seed = from; seed < from + 15; seed++) {
      const song = randomSong(seed), { song: back, report } = musicXmlToSong(readXml(fileOf(song)), "x")
      expect(facts(back), `Song ${seed}`).toEqual(facts(song))
      const [a, b, d] = [back.patterns.p1, back.patterns.p2, back.patterns.p3].map((p) => sorted(p.notes))
      expect([a, b], `Noten ${seed}`).toEqual([sorted(song.patterns.a.notes), sorted(song.patterns.b.notes)])
      // Wie lange ein Schlag klingt, steht bei Schlagzeug nicht auf dem Blatt.
      expect(d.map(([at, , pitch]) => [at, pitch]), `Schlagzeug ${seed}`).toEqual(sorted(song.patterns.d.notes).map(([at, , pitch]) => [at, pitch])); expect([report.changed, report.omitted]).toEqual([{}, {}])
    }
  })
})

it("mehr Stimmen, als ein System fasst: Kein Ton fehlt, nur Längen passt schon das Blatt an", () => {
  for (let seed = 100; seed < 130; seed++) {
    const song = randomSong(seed, 60, true), { song: back } = musicXmlToSong(readXml(fileOf(song)), "x"), hits = (notes: readonly Note[]) => sorted(notes).map(([at, , pitch]) => [at, pitch])
    expect([back.patterns.p1, back.patterns.p2].map((p) => hits(p.notes)), `Song ${seed}`).toEqual([hits(song.patterns.a.notes), hits(song.patterns.b.notes)])
  }
})
it("20.000 Noten lesen", () => {
  const song = randomSong(1), note: Note[] = Array.from({ length: 5000 }, (_, i) => [i * 240, 240, 40 + (i * 7) % 45, 90]), tracks = song.tracks.slice(0, 1).flatMap((t) => ["e", "f", "g", "h"].map((id) => ({ ...t, id, parts: [{ id: `b${id}`, pattern_id: "n", tick_start: 0, length: 1_200_000, offset: 0, mute: false }] })))
  const text = fileOf({ ...song, tracks, patterns: { n: { ...song.patterns.a, notes: note, length: 1_200_000 } } } as unknown as Song), from = performance.now(), { report } = musicXmlToSong(readXml(text), "x"), took = performance.now() - from
  expect(report.notes).toBe(20_000); expect(took).toBeLessThan(1500)
  if ((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SHOW_TIME) console.log(`${(text.length / 1e6).toFixed(1)} MB in ${Math.round(took)} ms`)
})

function joined(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
describe("Fremde Dateien", () => {
  for (const from of [0, 500, 1000, 1500]) it(`beschädigt, Lauf ${from}: ein Song oder ein eigener Fehler, nie etwas anderes`, async () => {
    const r = seededRandom(from + 1), bytes = [1, 2].map((seed) => new TextEncoder().encode(fileOf(randomSong(seed + from, 12)))), seen = { song: 0, error: 0 }
    const tokens = ["<", ">", "&", '"', "</note>", "<chord/>", "<duration>999999999</duration>", "-1", "1e99", "<backup><duration>9</duration></backup>", '<repeat direction="backward" times="99"/>', "constructor", "\u0000", "NaN"].map((x) => new TextEncoder().encode(x))
    for (let i = 0; i < 500; i++) {
      let data = bytes[i % 2].slice()
      for (let k = 1 + Math.floor(r() * 4); k > 0; k--) {
        const at = Math.floor(r() * data.length), kind = Math.floor(r() * 4)
        if (kind === 0) data[at] = Math.floor(r() * 256)
        else if (kind === 1) data = joined(data.subarray(0, at), data.subarray(Math.min(data.length, at + Math.floor(r() * 200))))
        else if (kind === 2) data = joined(data.subarray(0, at), tokens[Math.floor(r() * tokens.length)], data.subarray(at))
        // Zahl gegen Zahl: Die Datei bleibt lesbar, nur ihr Inhalt wird unsinnig.
        else for (let j = at; j < Math.min(at + 400, data.length); j++) if (data[j] >= 48 && data[j] <= 57 && r() < 0.2) data[j] = 48 + Math.floor(r() * 10)
      }
      try {
        const { song } = await readMusicXml(data.buffer, "x.xml"); seen.song++
        const all = Object.values(song.patterns).flatMap((p) => p.notes)
        expect(all.every((n) => n.every(Number.isInteger) && n[0] >= 0 && n[1] >= 1 && n[2] >= 0 && n[2] <= 127 && n[3] >= 1 && n[3] <= 127)).toBe(true)
        expect(song.tempo_map.every((t, k, l) => t.tick >= 0 && t.bpm > 0 && t.bpm <= 400 && (k === 0 || t.tick > l[k - 1].tick)) && song.tempo_map[0].tick === 0 && song.signature_map[0].tick === 0).toBe(true)
        expect(song.sections.every((s) => s.tick_end > s.tick_start) && song.chords.every((c) => c.name !== "" && c.name.length <= 40)).toBe(true)
      } catch (e) {
        if (!(e instanceof MusicXmlError)) throw e
        seen.error++
      }
    }
    expect(Math.min(seen.song, seen.error)).toBeGreaterThan(20)
  })
})
