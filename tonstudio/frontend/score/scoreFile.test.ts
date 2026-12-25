// Die MusicXML-Datei: Angaben für andere Notenprogramme. Gegen das Schema des W3C prüft sie ein Skript außerhalb des Repos.
import { describe, expect, it } from "vitest"
import { seededRandom } from "../core/random"
import type { MidiTrack, Note, Song } from "../types"
import { channelOf, fileBank } from "./instruments"
import { all, child, readXml, textOf } from "./readXml.test.helper"
import { songToScore, type ScoreOptions } from "./songScore"

const INFO = { software: "HydraHive Tonstudio", date: "2026-12-25", drumName: (pitch: number) => `Klang ${pitch}` }
const track = (id: string, more: object = {}, drums = false, program = 0) => ({
  id, kind: "midi", name: id, mute: false, solo: false, transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program, drums, drum_map: "gm" },
  parts: [{ id: `${id}1`, pattern_id: id, tick_start: 0, length: 7680, offset: 0, mute: false }], ...more,
}) as unknown as MidiTrack
const songOf = (tracks: MidiTrack[], notes: Record<string, Note[]>, more: object = {}) => ({
  id: "s", title: "Probe", key: null, tracks, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], sections: [], chords: [], score: { texts: [] },
  patterns: Object.fromEntries(Object.entries(notes).map(([id, list]) => [id, { name: "", kind: "notes", length: 7680, grid: { steps: 16, swing: 0 }, notes: list, events: [] }])), ...more,
}) as unknown as Song
const KIT: Note[] = [[0, 60, 36, 90], [0, 60, 42, 90], [480, 60, 38, 90]]
const file = (song: Song, options: Partial<ScoreOptions> = {}, info: object = {}) => songToScore(song, { trackId: null, grid: null, ...options })!.file({ ...INFO, ...info })
const BOESE = `<b>"Fett"</b> & Co ]]> -- \u0000\ud800`

describe("MusicXML-Datei", () => {
  it("Kopf mit Fassung, Software, Datum und Urheberhinweis", () => {
    const xml = file(songOf([track("a")], { a: [[0, 480, 60, 90]] }), {}, { copyright: BOESE }), root = readXml(xml.replace(/<!DOCTYPE[^>]*>\n/, ""))
    expect(xml).toContain('<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN"'); expect(root.attributes.version).toBe("4.0")
    expect([textOf(all(root, "encoding")[0], "software"), textOf(all(root, "encoding")[0], "encoding-date"), textOf(child(root, "identification")!, "rights")]).toEqual(["HydraHive Tonstudio", "2026-12-25", `<b>"Fett"</b> & Co ]]> --`])
  })
  it("je Spur Programm und Kanal ab 1, Schlagzeug auf 10 mit einem Klang je Tonhöhe, jede Note verweist darauf", () => {
    const root = readXml(file(songOf([track("a", {}, false, 33), track("d", {}, true), track("b", { instrument: { soundfont: "eigene", bank: 0, program: 5, drums: false } })], { a: [[0, 480, 40, 90]], d: KIT, b: [[0, 480, 60, 90]] })).replace(/<!DOCTYPE[^>]*>\n/, ""))
    const midi = all(root, "midi-instrument").map((m) => [m.attributes.id, ...["midi-channel", "midi-program", "midi-unpitched"].map((n) => all(m, n)[0]?.text ?? null)])
    expect(midi).toEqual([["P1-I1", "1", "34", null], ["P2-I37", "10", "1", "37"], ["P2-I39", "10", "1", "39"], ["P2-I43", "10", "1", "43"], ["P3-I1", "2", null, null]])
    expect(all(root, "instrument").map((i) => i.attributes.id).sort()).toEqual(["P2-I37", "P2-I39", "P2-I43"]); expect(all(root, "instrument-name").map((n) => n.text)).toContain("Klang 42")
    expect(Array.from({ length: 17 }, (_, i) => channelOf(false, i))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 14, 15, 16, 1, 2])
  })
  it("Bank: die beiden Bank-Regler in der Reihenfolge des Formats, immer 1 bis 16384", () => {
    expect([0, 1, 8, 127, 128, 129, 16383].map(fileBank)).toEqual([1, 129, 1025, 16257, 2, 130, 16384])
    expect(file(songOf([track("a", { instrument: { soundfont: "builtin", bank: 128, program: 5, drums: false } })], { a: [[0, 480, 60, 90]] }))).toContain("<midi-bank>2</midi-bank><midi-program>6</midi-program>")
  })
  it("Schlussstrich nur im letzten Takt des Songs, auch auf dem Blatt und mit dem leeren Takt für den Stift; Tonhöhen klingend", () => {
    const song = songOf([track("a", { transpose: 2 }), track("d", {}, true)], { a: [[0, 480, 60, 90]], d: KIT }), striche = (xml: string) => all(readXml(xml.replace(/<!DOCTYPE[^>]*>\n/, "")), "measure").flatMap((m) => (all(m, "barline").length > 0 ? [m.attributes.number] : []))
    expect(striche(file(song))).toEqual(["4", "4"]); const spare = songToScore(song, { trackId: null, grid: null, spare: true })!
    expect([striche(spare.xml), spare.bars.length, striche(spare.write(0, 2))]).toEqual([["4", "4"], 5, []]); expect(file(song)).not.toContain("transpose"); expect(file(song)).toContain("<step>D</step>")
  })
  it("zwei Klänge auf derselben Linie stehen beide in der Datei, auf dem Blatt ist es ein Kopf", () => {
    const song = songOf([track("d", {}, true)], { d: [[0, 60, 35, 90], [0, 60, 36, 90], [0, 60, 60, 90], [0, 60, 81, 90]] }), anschlaege = (xml: string) => all(readXml(xml.replace(/<!DOCTYPE[^>]*>\n/, "")), "unpitched").length
    expect([anschlaege(file(song)), anschlaege(songToScore(song, { trackId: null, grid: null })!.xml)]).toEqual([4, 2]); expect(file(song)).toContain('<instrument id="P1-I82"/>')
  })
  it("Töne unter der tiefsten Oktave des Formats stehen in der Datei eine höher, auf dem Blatt nicht", () => {
    const song = songOf([track("a")], { a: [[0, 480, 5, 90]] }); expect(all(readXml(file(song).replace(/<!DOCTYPE[^>]*>\n/, "")), "octave").map((o) => o.text)).toEqual(["0"]); expect(songToScore(song, { trackId: null, grid: null })!.xml).toContain("<octave>-1</octave>")
    for (const key of ["C# major", "A# minor", "Cb major", "C major"]) for (let pitch = 0; pitch < 24; pitch++) expect(file(songOf([track("a")], { a: [[0, 480, pitch, 90]] }, { key })), `${key} ${pitch}`).not.toContain("<octave>-")
  })
  it("Noten und Takte sind dieselben wie auf dem Blatt, das Blatt bleibt ohne die Zusätze", () => {
    const score = songToScore(songOf([track("a"), track("d", {}, true)], { a: [[0, 480, 60, 90], [700, 100, 64, 90]], d: KIT }), { trackId: null, grid: "1/8" })!
    const plain = (xml: string) => xml.slice(xml.indexOf('<part id="P1">')).replace(/<instrument id="[^"]*"\/>/g, ""); expect(plain(score.file(INFO))).toBe(plain(score.xml)); expect(score.xml).not.toMatch(/instrument|DOCTYPE|identification/)
  })
})

/** Zufallssongs fürs Schema: Taktwechsel, Akkorde, Triolen, Schlagzeug, zwei Systeme, Fremdtexte */
const schemaSong = (seed: number): Song => {
  const r = seededRandom(seed), step = [1, 40, 60, 80, 160, 240][seed % 6], notes = (low: number, high: number): Note[] => Array.from({ length: 60 }, () => [Math.floor((r() * 7680) / step) * step % 7680, 1 + Math.floor(r() * 1500), low + Math.floor(r() * (high - low)), 90])
  return songOf([track("a", { name: BOESE, transpose: seed % 5 }), track("d", { name: "" }, true), track("c", {}, false, 33)], { a: notes(30, 95), d: notes(27, 88), c: notes(0, 127) }, {
    title: seed % 3 ? BOESE : "", key: [null, "Eb minor", "A major", "Cb major"][seed % 4],
    signature_map: [{ tick: 0, num: [4, 3, 6, 7, 5, 1][seed % 6], den: [4, 4, 8, 8, 4, 64][seed % 6] }, { tick: 3000 + Math.floor(r() * 999), num: 3, den: 4 }], tempo_map: [{ tick: 0, bpm: 97.3 }, { tick: 777, bpm: 180, ramp: true }, { tick: 3000, bpm: 60 }],
    chords: ["Am7", "N.C.", "C/G", "F#dim", "Bbmaj7", BOESE, "Gsus4", "D9", "Eaug"].map((name, i) => ({ tick: i * 700, name })), sections: [{ id: "s", name: BOESE, kind: "verse", tick_start: 0, tick_end: 3000, lyrics_section: null }],
  })
}
const GRIDS = [null, "1/4", "1/8", "1/8t", "1/16", "1/16t", "1/32"] as const
it("Dateien für die Schema-Prüfung sind wohlgeformt", async () => {
  const folder = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.SCORE_OUT
  const files = Array.from({ length: folder ? 84 : 12 }, (_, seed) => file(schemaSong(seed), { grid: GRIDS[seed % 7], trackId: seed % 4 === 3 ? ["a", "d", "c"][seed % 3] : null }, { copyright: seed % 2 ? BOESE : null }))
  for (const xml of files) expect(all(readXml(xml.replace(/<!DOCTYPE[^>]*>\n/, "")), "note").length).toBeGreaterThan(10)
  if (!folder) return
  const { writeFileSync } = await import(/* @vite-ignore */ ["node", "fs"].join(":")) as { writeFileSync: (path: string, text: string) => void }
  files.forEach((xml, i) => writeFileSync(`${folder}/song-${i}.musicxml`, xml))
})
