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
