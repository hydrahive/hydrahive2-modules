// Noten mit eigenem Sample: getrennt von den Noten des Synthesizers, nach der geschriebenen Tonhöhe.
import { describe, expect, it } from "vitest"
import { newPad } from "../edit/pads"
import { SongEventCache } from "../engine/songEvents"
import { songToMidi } from "../midi/fromSong"
import { choose, planAt } from "../studio/livePlan"
import { liveSong } from "../studio/liveSong"
import type { MidiTrack, Note, Song } from "../types"
import { flattenSong } from "./flatten"

const BAR = 1920
const spur = (more: Partial<MidiTrack> = {}) => ({
  id: "a", kind: "midi", name: "A", transpose: 0, velocity_offset: 0, delay_ms: 0, instrument: { soundfont: "builtin", bank: 0, program: 0, drums: true }, pads: { 36: newPad("k.wav") },
  parts: [{ id: "b", pattern_id: "p", tick_start: 0, length: 2 * BAR, offset: 0, mute: false }], ...more }) as unknown as MidiTrack
const muster = (notes: Note[]) => ({ name: "", kind: "drums", length: BAR, grid: { steps: 16, swing: 0 }, notes, events: [] })
const lied = (notes: Note[], more: Partial<MidiTrack> = {}, a: Note[] = []) => ({
  id: "s", title: "T", ppq: 480, key: null, sections: [], score: { ref: null }, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }],
  patterns: { p: muster(notes), a: muster(a) }, tracks: [spur(more)] }) as unknown as Song
/** „Art Tick:Ton/Anschlag“ */
const klang = (s: Song) => flattenSong(s)[0].events.flatMap((e) => (e.type === "on" || e.type === "hit" ? [`${e.type} ${Math.round(e.time * 960)}:${e.pitch}/${e.velocity}`] : []))
const eins = (s: Song) => klang(s).filter((x) => Number(x.split(" ")[1].split(":")[0]) < BAR)

describe("Noten mit Sample", () => {
  it("gehen nicht an den Synthesizer, die übrigen schon", () => {
    expect(eins(lied([[0, 240, 36, 100], [480, 240, 38, 90]]))).toEqual(["hit 0:36/100", "on 480:38/90"])
    expect(flattenSong(lied([[0, 240, 36, 100]]))[0].events.some((e) => e.type === "off")).toBe(false)
  })
  it("`transpose` verschiebt nur den Synthesizer, auch über den Rand hinaus, der Anschlag-Versatz gilt für beide", () => {
    const s = lied([[0, 240, 36, 100], [480, 240, 38, 90]], { transpose: 5, velocity_offset: 20 })
    expect(eins(s)).toEqual(["hit 0:36/120", "on 480:43/110"])
    expect(eins(lied([[0, 240, 36, 100], [480, 240, 38, 90]], { transpose: -60 }))).toEqual(["hit 0:36/100"])
    // 31 + 5 klingt wie 36, geschrieben ist aber 31
    expect(eins(lied([[0, 240, 31, 100]], { transpose: 5 }))).toEqual(["on 0:36/100"])
  })
  it("Wirbel, Verschiebung und Wahrscheinlichkeit wie ohne Sample", () => {
    const notes: Note[] = [[0, 240, 36, 100, { r: 4 }], [480, 240, 36, 100, { s: 30 }], ...Array.from({ length: 8 }, (_, i): Note => [960 + i * 120, 60, 36, 80, { p: 0.5 }])]
    const mit = klang(lied(notes)).map((x) => x.replace("hit", "on"))
    expect(mit).toEqual(klang(lied(notes, { pads: undefined })))
    expect(mit.slice(0, 5)).toEqual(["on 0:36/100", "on 60:36/100", "on 120:36/100", "on 180:36/100", "on 510:36/100"])
    expect(mit.length).toBeLessThan(26)
  })
  it("Überlappen bleibt, gleichzeitig zählt der lautere; ganz vor dem Songanfang fehlt die Note wie sonst auch", () => {
    expect(eins(lied([[0, 960, 36, 60], [0, 240, 36, 100], [480, 240, 36, 90]]))).toEqual(["hit 0:36/100", "hit 480:36/90"])
    const frueh = (pads?: MidiTrack["pads"]) => eins(lied([[0, 96, 36, 100], [48, 480, 36, 90]], { delay_ms: -100, pads })).map((x) => x.replace("hit", "on"))
    expect(frueh({ 36: newPad("k.wav") })).toEqual(frueh())
  })
  it("Live-Umschalten trifft die Samples weiter, auch transponiert", () => {
    const s = lied([[0, 240, 36, 100], [480, 240, 38, 90]], { transpose: 100, velocity_offset: 10, slots: { A: "a" } }, [[0, 240, 36, 70], [240, 240, 20, 60]])
    const at = { song: s, tick: 100, loop: null }
    const live = liveSong(s, new Map([["a", choose(undefined, "A", at)]]), null)
    expect(klang(live).slice(0, 3)).toEqual(["hit 0:36/110", `hit ${BAR}:36/80`, `on ${BAR + 240}:120/70`])
    expect(klang(liveSong(s, new Map([["a", planAt({ ...at, tick: 0 }, "A")]]), null))[0]).toBe("hit 0:36/80")
  })
  it("MIDI-Datei: dieselbe wie ohne Samples, auch wo `transpose` aus dem Bereich führt", () => {
    for (const transpose of [0, 5, -40, 100]) {
      const datei = (pads?: MidiTrack["pads"]) => new Uint8Array(songToMidi(lied([[0, 240, 36, 100], [480, 240, 38, 90], [480, 100, 36, 50]], { transpose, pads })))
      expect(datei({ 36: newPad("k.wav") })).toEqual(datei())
    }
  })
  it("Ein neues Sample schreibt die Spur neu aus, eine geänderte Einstellung nicht", () => {
    const cache = new SongEventCache()
    const s = lied([[0, 240, 36, 100]])
    const mit = (pads: MidiTrack["pads"]) => cache.read({ ...s, tracks: [{ ...s.tracks[0], pads } as MidiTrack] }).tracks[0].events
    const erst = mit({ 36: newPad("k.wav") })
    expect(mit({ 36: { ...newPad("k.wav"), tune: 3 } })).toBe(erst)
    expect(mit({ 38: newPad("k.wav") })[0].type).toBe("on")
  })
})
