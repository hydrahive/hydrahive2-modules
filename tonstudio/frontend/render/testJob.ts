// Kleiner Auftrag für die Tests des Render-Programms: eine Audiospur mit einem Clip, ohne Klangbank
import { fileURLToPath } from "node:url"

export const RATE = 48000
const file = (path: string) => fileURLToPath(new URL(path, import.meta.url))
export const WORKLETS = {
  synth: file("../vendor/spessasynth/lib/spessasynth_processor.min.js"),
  dynamics: file("../engine/dynamics.worklet.js"),
  stretch: file("../vendor/signalsmith/SignalsmithStretch.js"),
}
/** Steht für alles, was aus fremden Dateien kommt und nie in einer Antwort auftauchen darf */
export const SECRET = "Geheim/Liedzeile.wav"

const base = { name: SECRET, role: "other", color: null, gain_db: 0, pan: 0, mute: false, solo: false, inserts: [], sends: {}, automation: [] }
export const clip = (more: object = {}) => ({ id: "c", source_rel: SECRET, t_start: 0, src_start: 0, src_end: 0.5, gain_db: 0, fade_in: 0, fade_out: 0, ...more })
export const audioTrack = (clips: object[] = [clip()]) => ({ ...base, id: "a", kind: "audio", clips })
export const midiTrack = (soundfont = "builtin", more: object = {}) => ({
  ...base, id: "m", kind: "midi", transpose: 0, velocity_offset: 0, delay_ms: 0, parts: [], instrument: { soundfont, bank: 0, program: 0, drums: false, drum_map: "gm" }, ...more,
})
export const song = (tracks: object[]) => ({
  format: "hydrahive.song", format_version: 2, id: "s", version: 1, title: SECRET, ppq: 480, bpm: 120, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 120 }],
  signature_map: [{ tick: 0, num: 4, den: 4 }], ["key"]: null, chords: [], sections: [], patterns: {}, tracks, master: { gain_db: 0, loudness_lufs: -14 },
  lyrics: { ref: null }, score: { ref: null }, created_at: "", updated_at: "",
})
/** Auftrag über eine halbe Sekunde. Die Nummern der Dateien stimmen erst, wenn jemand sie öffnet. */
export const job = (more: object = {}) => ({
  song: song([audioTrack()]), from: 0, to: 0.5, end: 0.5, sampleRate: RATE, output: 3, banks: {}, sounds: { [SECRET]: { fd: 4, frames: RATE / 2, channels: 1 } }, worklets: WORKLETS, ...more,
})
