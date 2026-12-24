import { describe, expect, it } from "vitest"
import { addTake, hearOnly } from "../../edit/takes"
import type { AudioTrack, Song } from "../../types"
import { songEnd } from "../facts"
import { buildPrompt, type Wish } from "./prompt"
import { problemOf, templateOf } from "./range"

const spur = (id: string, more = {}) => ({ id, kind: "midi", name: id, mute: false, solo: false, gain_db: 0, pan: 0, instrument: {}, parts: [{ id: `b${id}`, pattern_id: "p", tick_start: 0, length: 7680, offset: 0, mute: false }], ...more })
const lied = (...tracks: object[]) => ({ id: "s", title: "T", key: "E minor", tempo_map: [{ tick: 0, bpm: 120 }], signature_map: [{ tick: 0, num: 4, den: 4 }], chords: [], sections: [],
  patterns: { p: { name: "", kind: "notes", length: 7680, grid: { steps: 16, swing: 0 }, notes: [[0, 240, 60, 100]], events: [] } }, tracks }) as unknown as Song
const wunsch = (w: Partial<Wish> = {}): Wish => ({ style: "rock", extra: "", faith: "close", lyrics: "", vocals: false, voice: "female", ...w })
const fassung = { name: "Rock", source_rel: "c.mp3", duration: 20, at: 0, late: 0.046 }

describe("Vorlage", () => {
  it("nur hörbare eigene Spuren, eine Fassung auf Solo ändert daran nichts", () => {
    const s = addTake(lied(spur("a"), spur("b", { mute: true })), fassung)
    expect([templateOf(s, null).song.tracks.map((t) => t.id), templateOf(s, null).to]).toEqual([["a"], 10])
    expect(templateOf(s, { from: 960, to: 3840 })).toMatchObject({ from: 1, to: 4 })
  })
  it("nennt, was nicht geht", () => {
    const p = (s: Song, loop: { from: number; to: number } | null = null) => problemOf(templateOf(s, loop))
    expect([p(lied()), p(lied(spur("a", { mute: true }))), p(lied(spur("a")), { from: 0, to: 960 }), p(lied(spur("a")), { from: 0, to: 960 * 308 }), p(lied(spur("a")))]).toEqual(["empty", "empty", "short", "long", null])
  })
})

describe("Fassung im Song", () => {
  it("liegt oben, allein hörbar, Versatz ausgeglichen; der Song reicht bis zu ihrem Ende", () => {
    const s = addTake(lied(spur("a")), fassung)
    const t = s.tracks[0] as AudioTrack
    expect([t.name, t.solo, t.clips[0].t_start, t.clips[0].src_start, t.clips[0].src_end]).toEqual(["Rock", true, 0, 0.046, 20])
    expect(songEnd(s)).toBe(Math.ceil((20 - 0.046) * 960))
    expect((addTake(lied(spur("a")), { ...fassung, at: 4 }).tracks[0] as AudioTrack).clips[0]).toMatchObject({ t_start: 4 - 0.046, src_start: 0 })
  })
  it("Vergleichen: eine Fassung, die andere, die eigene Skizze", () => {
    const s = addTake(addTake(lied(spur("a")), fassung), { ...fassung, name: "Jazz" })
    const [jazz, rock] = s.tracks
    const an = (x: Song) => x.tracks.map((t) => [t.solo, t.mute])
    expect(an(s)).toEqual([[true, false], [false, false], [false, false]])
    const skizze = hearOnly(s, null)
    expect(an(skizze)).toEqual([[false, true], [false, true], [false, false]])
    expect(an(hearOnly(skizze, rock.id))).toEqual([[false, true], [true, false], [false, false]])
    expect(hearOnly(s, jazz.id)).toBe(s)
  })
})

describe("Auftrag", () => {
  it("Tempo und Tonart, instrumental oder mit Text; bei wechselndem Tempo steht keins da", () => {
    const s = lied(spur("a"))
    expect(buildPrompt(s, 0, wunsch())).toMatch(/intact on its exact timeline and tempo \(120 BPM, E minor\).*distorted guitars.*Instrumental only, no vocals\.$/)
    expect(buildPrompt(s, 0, wunsch({ vocals: true, lyrics: "[Verse]\nHallo", voice: "male" }))).toMatch(/male vocals.*\nLyrics:\n\[Verse\]\nHallo$/)
    expect(buildPrompt({ ...s, key: null, tempo_map: [{ tick: 0, bpm: 120 }, { tick: 960, bpm: 90 }] }, 0, wunsch())).toContain("timeline and tempo. Replace")
    expect(buildPrompt(s, 0, wunsch({ style: null, extra: "with bagpipes", faith: "free" }))).toMatch(/inspiration.*with bagpipes/)
  })
})

it("Vorlage: Ein stummer Auslöser geht lautlos mit, zählt aber nicht als Spur; der Limiter bleibt draußen", () => {
  const kette = { on: true, source: "k", pitch: 36, amount_db: 12, attack_ms: 5, release_ms: 200 }
  const mit = (on: boolean) => {
    const s = lied(spur("a", { sidechain: { ...kette, on } }), spur("k", { mute: true }), spur("x", { mute: true }))
    return templateOf({ ...s, master: { gain_db: 3, loudness_lufs: -14, limiter: { on: true, ceiling_db: -1, release_ms: 100 } } }, null)
  }
  const an = mit(true); expect(an.song.tracks.map((t) => [t.id, t.mute])).toEqual([["a", false], ["k", true]])
  expect([an.tracks, an.song.master.gain_db, an.song.master.limiter]).toEqual([1, 0, undefined])
  expect(mit(false).song.tracks.map((t) => t.id)).toEqual(["a"])
})

it("Vorlage: Kurven von Spuren und Gruppen gehen mit, die der Summe nicht", () => {
  const automation = [{ param: "gain_db" as const, on: true, points: [{ tick: 0, value: -20 }] }]
  const s = lied(spur("a", { automation, group: "g" }))
  const { song } = templateOf({ ...s, groups: [{ id: "g", name: "G", color: null, mute: false, solo: false, automation }], master: { gain_db: 3, loudness_lufs: -14, automation } }, null)
  expect([song.tracks[0].automation, song.groups![0].automation, song.master.automation]).toEqual([automation, automation, undefined])
})
