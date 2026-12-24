// Nichts vom Mikrofon darf in eine Vorlage für das Musikmodell. Der Server prüft das noch einmal: tests/test_recordings_lyria.py.
import { describe, expect, it } from "vitest"
import type { AudioTrack, MidiTrack, Song } from "../../types"
import { templateOf } from "./range"

const MIC = `tonstudio/recordings/${"a".repeat(32)}.flac`, MIC2 = "tonstudio/clips/../recordings/b.flac", KICK = "tonstudio/clips/kick.wav"
const pad = (source_rel: string) => ({ source_rel, start_s: 0, end_s: null, tune: 0, gain_db: 0, pan: 0, choke: 0 })
const clip = (source_rel: string) => ({ id: source_rel, source_rel, t_start: 0, src_start: 0, src_end: 2, gain_db: 0, fade_in: 0, fade_out: 0 })
const midi = (id: string, more = {}) => ({ id, kind: "midi", name: id, mute: false, solo: false, gain_db: 0, pan: 0, instrument: {}, parts: [{ id: `b${id}`, pattern_id: "p", tick_start: 0, length: 7680, offset: 0, mute: false }], ...more })
const audio = (id: string, sources: string[], more = {}) => ({ id, kind: "audio", name: id, mute: false, solo: false, gain_db: 0, pan: 0, clips: sources.map(clip), ...more })
const kette = (source: string) => ({ sidechain: { on: true, source, pitch: null, amount_db: 12, attack_ms: 5, release_ms: 200 } })
const vorlage = (tracks: object[], more = {}) => templateOf({
  id: "s", title: "T", key: null, tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [], master: { gain_db: 0, loudness_lufs: -14 },
  patterns: { p: { name: "", kind: "notes", length: 7680, grid: { steps: 16, swing: 0 }, notes: [[0, 240, 36, 100]], events: [] } }, tracks, ...more,
} as unknown as Song, null)
const sauber = (t: ReturnType<typeof templateOf>) => expect(JSON.stringify(t.song)).not.toContain("recordings")

describe("Aufnahmen vom Mikrofon in der Vorlage", () => {
  it("Pad mit Aufnahme fällt weg, die Spur bleibt und spielt ihr Instrument", () => {
    const t = vorlage([midi("a", { pads: { 36: pad(MIC) } })])
    sauber(t); expect([t.withoutRecordings, t.tracks, t.notes, (t.song.tracks[0] as MidiTrack).pads]).toEqual([true, 1, true, {}])
  })
  it("Auslöser mit Aufnahme geht ohne sie mit, auch über eine Gruppe und mit Loops", () => {
    const t = vorlage([midi("a", kette("g")), audio("g", [MIC], { slots: { A: { source_rel: MIC2, bars: 1 } } })])
    sauber(t); expect([t.withoutRecordings, t.song.tracks.map((x) => x.id), (t.song.tracks[1] as AudioTrack).clips]).toEqual([true, ["a", "g"], []])
    const gruppe = vorlage([midi("a", { group: "b" }), audio("g", [MIC], { mute: true })], { groups: [{ id: "b", name: "", color: null, mute: false, solo: false, ...kette("g") }] })
    sauber(gruppe); expect([gruppe.withoutRecordings, gruppe.song.tracks.length]).toEqual([true, 2])
  })
  it("stummer MIDI-Auslöser verliert sein aufgenommenes Pad", () => {
    const t = vorlage([midi("a", kette("k")), midi("k", { mute: true, pads: { 36: pad(MIC), 38: pad(KICK) } })])
    sauber(t); expect([t.withoutRecordings, Object.keys((t.song.tracks[1] as MidiTrack).pads!)]).toEqual([true, ["38"]])
  })
  it("gemischt: gewöhnliche Samples und Clips bleiben, der Song selbst ändert sich nicht", () => {
    const tracks = [midi("a", { pads: { 36: pad(MIC2), 38: pad(KICK) }, ...kette("g") }), audio("g", [KICK, MIC])], davor = JSON.stringify(tracks), t = vorlage(tracks)
    sauber(t); expect(t.withoutRecordings).toBe(true)
    expect((t.song.tracks[0] as MidiTrack).pads).toEqual({ 38: pad(KICK) }); expect((t.song.tracks[1] as AudioTrack).clips.map((c) => c.source_rel)).toEqual([KICK])
    expect(JSON.stringify(tracks)).toBe(davor)
  })
  it("ohne Aufnahmen bleibt alles, und es steht kein Hinweis da", () => {
    const pads = { 36: pad(KICK) }, t = vorlage([midi("a", { pads, ...kette("g") }), audio("g", [KICK])])
    expect([t.withoutRecordings, (t.song.tracks[0] as MidiTrack).pads]).toEqual([false, pads]); expect((t.song.tracks[1] as AudioTrack).clips).toHaveLength(1)
  })
  it("eine Spur, die ohnehin nicht mitgeht, löst keinen Hinweis aus", () => {
    const t = vorlage([midi("a"), audio("g", [MIC]), midi("k", { mute: true, pads: { 36: pad(MIC) } })])
    sauber(t); expect([t.withoutRecordings, t.song.tracks.map((x) => x.id)]).toEqual([false, ["a"]])
  })
})
