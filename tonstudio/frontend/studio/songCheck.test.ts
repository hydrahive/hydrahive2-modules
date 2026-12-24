import { expect, it } from "vitest"
import { isSong } from "./songCheck"

const lied = (gruppe: object) => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: "T", ppq: 480, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }], key: null, chords: [], sections: [], patterns: {},
  tracks: [{ id: "a", name: "a", kind: "audio", role: "full", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [], clips: [], group: "g" }],
  groups: [{ id: "g", name: "", color: null, mute: false, solo: false, ...gruppe }], master: { gain_db: 0, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
})
it.each([[{}, true], [{ gain_db: -60, pan: 1 }, true], [{ gain_db: 24, pan: -1 }, true], [{ gain_db: 24.1 }, false], [{ gain_db: -61 }, false], [{ pan: 1.1 }, false], [{ gain_db: null }, false], [{ pan: "links" }, false], [{ gain_db: NaN }, false]])(
  "Gruppe mit %o: %s", (gruppe, gut) => expect(isSong(lied(gruppe))).toBe(gut))

const KETTE = { on: true, source: "weg", pitch: 36, amount_db: 12, attack_ms: 5, release_ms: 200 }
it.each([[{}, true], [{ source: null, pitch: null }, true], [{ source: "" }, false], [{ pitch: 128 }, false], [{ pitch: 1.5 }, false], [{ amount_db: 49 }, false], [{ attack_ms: 0 }, false], [{ on: 1 }, false], [{ release_ms: undefined }, false]])(
  "Seitenkette mit %o: %s, auch wenn der Auslöser fehlt", (teil, gut) => {
    const s = lied({ sidechain: { ...KETTE, ...teil } }), an = lied({})
    expect(isSong(s)).toBe(gut)
    expect(isSong({ ...an, tracks: [{ ...an.tracks[0], sidechain: { ...KETTE, ...teil } }] })).toBe(gut)
  })
it.each([[{ on: true, ceiling_db: -24, release_ms: 1000 }, true], [{ on: true, ceiling_db: 0.1, release_ms: 100 }, false], [{ on: true, ceiling_db: -1 }, false], [null, false]])(
  "Limiter %o: %s", (limiter, gut) => expect(isSong({ ...lied({}), master: { gain_db: 0, loudness_lufs: -14, limiter } })).toBe(gut))
