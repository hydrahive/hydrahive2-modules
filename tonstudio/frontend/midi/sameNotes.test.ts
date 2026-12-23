// E7: Wiedergabe, Render und MIDI-Export desselben Songs liefern dieselben Noten, bei jedem Lauf. Wiedergabe liest über
// `SongEventCache`, Render und Einfrieren über `flattenSong`. Die exportierte Datei wird wieder eingelesen.
import { describe, expect, it } from "vitest"
import { flattenSong, type TrackEvents } from "../core/flatten"
import { seededRandom } from "../core/random"
import { tempoClock } from "../core/time"
import { SongEventCache } from "../engine/songEvents"
import type { MidiTrack, Note, NoteExtra, Part, Pattern, Song } from "../types"
import { songToMidi } from "./fromSong"
import { readMidi } from "./read"

const BAR = 1920
const TEMPO = [{ tick: 0, bpm: 120 }, { tick: 2 * BAR, bpm: 97 }, { tick: 5 * BAR, bpm: 141 }]
function lied(patterns: Pattern[], parts: Partial<Part>[][], track: Partial<MidiTrack> = {}): Song {
  return {
    format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4",
    tempo_map: TEMPO, signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [],
    patterns: Object.fromEntries(patterns.map((p, i) => [`p${i}`, p])),
    tracks: parts.map((list, i) => ({
      id: `t${i}`, name: "Beat", kind: "midi", role: "drums", color: null, gain_db: 0, pan: 0, mute: false, solo: false,
      inserts: [], sends: {}, automation: [], transpose: 0, velocity_offset: 0, delay_ms: 0,
      instrument: { soundfont: "builtin", bank: 0, program: 0, drums: i === 0, drum_map: "gm" }, ...track,
      parts: list.map((p, k) => ({ id: `b${i}${k}`, pattern_id: "p0", tick_start: 0, length: BAR, offset: 0, mute: false, ...p })),
    })),
    master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
  }
}

type Sound = [start: number, end: number, pitch: number, velocity: number]
const inOrder = (list: Sound[]) => list.sort((a, b) => a[0] - b[0] || a[2] - b[2])
function pairs(events: { tick: number; on: boolean; pitch: number; velocity: number }[]): Sound[] {
  const open = new Map<number, Sound[]>()
  const out: Sound[] = []
  for (const { tick, on, pitch, velocity } of events) {
    if (on) {
      const sound: Sound = [tick, -1, pitch, velocity]
      out.push(sound)
      open.set(pitch, [...(open.get(pitch) ?? []), sound])
    } else open.get(pitch)!.shift()![1] = tick
  }
  return inOrder(out)
}
const clock = tempoClock(TEMPO)
const ausListe = ({ events }: TrackEvents) => pairs(events.flatMap((e) =>
  (e.type === "event" ? [] : [{ tick: Math.round(clock.toTicks(e.time)), on: e.type === "on", pitch: e.pitch, velocity: e.type === "on" ? e.velocity : 0 }])))
const render = (s: Song) => flattenSong(s).map(ausListe)
const wiedergabe = (s: Song) => new SongEventCache().read(s).tracks.map(({ trackId, events, delay = 0 }) =>
  ausListe({ trackId, events: events.map((e) => ({ ...e, time: e.time + delay })) }))
const datei = async (s: Song) => (await readMidi(songToMidi(s), "x.mid")).tracks.slice(1).map((events) => pairs(events.flatMap(({ ticks, statusByte, data }) => {
  const kind = statusByte & 0xf0
  return statusByte < 0xf0 && (kind === 0x90 || kind === 0x80) ? [{ tick: ticks, on: kind === 0x90 && data[1] > 0, pitch: data[0], velocity: data[1] }] : []
})))
/** Einsätze. Gleichzeitige derselben Taste sind in der Wiedergabe einer, der lauteste. */
const einsaetze = (list: Sound[]) => {
  const loudest = new Map<string, number>()
  for (const [start, , pitch, velocity] of list) loudest.set(`${start}/${pitch}`, Math.max(velocity, loudest.get(`${start}/${pitch}`) ?? 0))
  return [...loudest].sort(([a], [b]) => (a < b ? -1 : 1))
}

const BEAT: Pattern = {
  name: "Beat", kind: "drums", length: BAR, events: [],
  grid: { steps: 16, swing: 0.6, rows: { 38: { swing: 0 }, 46: { mute: true } } },
  notes: Array.from({ length: 16 }, (_, i): Note[] => [
    [i * 120, 50, 42, 60 + i, { p: 0.5 }], [i * 120, 40, 38, 100, { p: 0.3, r: 1 + (i % 8), s: (i % 5) - 2 }], [i * 120, 50, 46, 90],
  ]).flat(),
}

describe("Wahrscheinlichkeiten: Wiedergabe, Render und Export (E7)", () => {
  const s = lied([BEAT], [[{ length: 7 * BAR }, { tick_start: 8 * BAR, length: 2 * BAR }], [{ tick_start: 100, length: 3 * BAR, offset: 480 }]])

  it("liefern dieselben Noten mit Anfang, Ende, Tonhöhe und Anschlag", async () => {
    const soll = render(s)
    const ohneWuerfeln = render({ ...s, patterns: { p0: { ...BEAT, notes: BEAT.notes.map((n): Note => [n[0], n[1], n[2], n[3], { ...n[4], p: 1 }]) } } })
    soll.forEach((list, i) => {
      expect(list.length).toBeGreaterThan(20)
      expect(list.length).toBeLessThan(ohneWuerfeln[i].length * 0.7)
    })
    expect(wiedergabe(s)).toEqual(soll)
    expect(await datei(s)).toEqual(soll)
  })
  it("zwei Läufe sind gleich, auch nach Speichern und Laden, die Datei Byte für Byte", () => {
    const geladen = JSON.parse(JSON.stringify(s)) as Song
    expect(flattenSong(geladen)).toEqual(flattenSong(s))
    expect(new Uint8Array(songToMidi(geladen))).toEqual(new Uint8Array(songToMidi(s)))
  })
  it("150 Zufallssongs mit allen Zusätzen: dieselben Einsätze", async () => {
    const random = seededRandom(7)
    const bis = (n: number) => Math.floor(random() * n)
    for (let i = 0; i < 150; i++) {
      const patterns = Array.from({ length: 2 }, (): Pattern => {
        const length = 200 + bis(4000)
        const extra = (): NoteExtra => ({ p: random(), r: 1 + bis(8), s: bis(400) - 200 })
        return {
          name: "", kind: "drums", length, events: [],
          grid: { steps: 1 + bis(64), swing: random(), rows: { 40: { swing: random(), solo: bis(6) === 0 }, 41: { mute: bis(2) === 0 } } },
          notes: Array.from({ length: 30 }, (): Note => [bis(length), 1 + bis(600), 40 + bis(4), 1 + bis(127), extra()]),
        }
      })
      const parts = () => Array.from({ length: 3 }, (): Partial<Part> => ({ pattern_id: `p${bis(2)}`, tick_start: bis(9000), length: 1 + bis(9000), offset: bis(5000) }))
      const song = lied(patterns, [parts(), parts()], { transpose: bis(20) - 10, velocity_offset: bis(60) - 30, delay_ms: bis(80) })
      const soll = render(song).map(einsaetze)
      expect(wiedergabe(song).map(einsaetze)).toEqual(soll)
      expect((await datei(song)).map(einsaetze)).toEqual(soll)
    }
  })
})
