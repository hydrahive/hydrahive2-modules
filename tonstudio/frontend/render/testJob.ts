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
/** Auftrag über einen Schlag, bei 120 BPM eine halbe Sekunde. Die Nummern der Dateien stimmen erst, wenn jemand sie öffnet. */
export const job = (more: object = {}) => ({
  song: song([audioTrack()]), range: { from_tick: 0, to_tick: 480 }, sampleRate: RATE, output: 3, banks: {}, sounds: { [SECRET]: { fd: 4, frames: RATE / 2, channels: 1 } }, worklets: WORKLETS, ...more,
})

const common = { id: "p", state: "open", title: SECRET, reason: SECRET, song_version: 1, origin: { agent_id: "", agent: SECRET, session_id: "", user: "", created_at: "" }, updated_at: "" }
export const pattern = (notes: number[][] = [[0, 240, 60, 100]], length = 1920) => ({ name: SECRET, kind: "notes", length, grid: { steps: 16, swing: 0 }, notes, events: [] })
export const notesProposal = (target: object = {}) => ({
  ...common, kind: "melody", target: { track_id: "m", new_track: null, transpose: 0, velocity_offset: 0, ...target }, tick_start: 1920, length: 1920, pattern: pattern(),
})
export const section = (id: string, tick_start: number, tick_end: number) => ({ id, name: id, tick_start, tick_end, color: null })
export const orderProposal = (sections: object[], order: string[]) => ({ ...common, kind: "arrangement", sections, order })
export const mixProposal = (changes: object[]) => ({ ...common, kind: "mix", changes })
export const lyricsProposal = () => ({ ...common, kind: "lyrics", text: SECRET, before: "" })
