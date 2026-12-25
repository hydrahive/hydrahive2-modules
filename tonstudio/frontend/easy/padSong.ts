// Song für „Einfach losspielen“: je Spur drei Stücke auf den Plätzen A bis C, dazu eine Spur für eigene Dateien.
// Ein Pad startet am nächsten Taktstrich, die Stücke liegen also beliebig gegeneinander verschoben. Damit trotzdem alles zusammenpasst,
// benutzen sie nur die fünf Töne A C D E G: Zwischen ihnen gibt es keinen Halbton, nichts reibt sich.
import { beatPattern } from "../beats/startBeats"
import { BAR, melodyPattern, STEP } from "../templates/notation"
import type { AudioTrack, MidiTrack, Note, Pattern, SlotName, SongDraft } from "../types"

export const PAD_ROWS = ["A", "B", "C"] as const satisfies readonly SlotName[]
export const PAD_PIECES = ["beat", "beat_calm", "beat_full", "bass", "bass_long", "bass_run", "keys", "keys_long", "keys_single", "tune", "tune_calm", "tune_answer"] as const
export type PadPiece = (typeof PAD_PIECES)[number]

const [A, C, D, E, G] = [57, 60, 62, 64, 67]
const HOME = [A, C, E, G], OPEN = [G - 12, A, D, E]
/** Griffe als [Sechzehntel, Dauer, Töne] */
function chords(bars: number, hits: readonly (readonly [step: number, length: number, tones: readonly number[]])[]): Pattern {
  const notes = hits.flatMap(([step, length, tones]) => tones.map((pitch): Note => [step * STEP, length * STEP, pitch, 80]))
  return { name: "", kind: "notes", length: bars * BAR, grid: { steps: bars * 16, swing: 0 }, notes, events: [] }
}
const calm = (): Pattern => { const beat = beatPattern("pop"); return { ...beat, notes: beat.notes.filter((n) => n[2] === 36 || n[2] === 42) } }

const PIECES: Record<PadPiece, () => Pattern> = {
  beat: () => beatPattern("pop"), beat_calm: calm, beat_full: () => beatPattern("house"),
  bass: () => melodyPattern("", "A1:4! -:2 A1:2 -:4 G1:4 | A1:4! -:2 A1:2 -:2 C2:2 D2:4"),
  bass_long: () => melodyPattern("", "A1:16 | D2:8 E2:8"),
  bass_run: () => melodyPattern("", "A1:2! A1:2 A2:2 A1:2 G1:2 A1:2 C2:2 D2:2 | A1:2! A1:2 A2:2 A1:2 E2:2 D2:2 C2:2 G1:2"),
  keys: () => chords(2, [[0, 3, HOME], [6, 2, HOME], [10, 4, HOME], [16, 3, OPEN], [22, 2, OPEN], [26, 4, OPEN]]),
  keys_long: () => chords(2, [[0, 16, HOME], [16, 16, OPEN]]),
  keys_single: () => chords(1, [A, E, G, C + 12, G, E, D + 12, G].map((pitch, i) => [i * 2, 2, [pitch]] as const)),
  tune: () => melodyPattern("", "E5:4! G5:2 A5:6 G5:4 | E5:4 D5:2 C5:6 -:4 | E5:4! G5:2 A5:4 C6:4 A5:2 | G5:8 -:8"),
  tune_calm: () => melodyPattern("", "A5:16 | G5:8 E5:8"),
  tune_answer: () => melodyPattern("", "-:4 C6:2! A5:2 G5:4 E5:4 | -:4 D5:2 E5:2 G5:8"),
}

export interface PadNames {
  title: string
  track: (id: "drums" | "bass" | "keys" | "melody" | "file") => string
  piece: (id: PadPiece) => string
}

export function padSong({ title, track, piece }: PadNames): SongDraft {
  const base = { color: null, pan: 0, mute: false, solo: false, inserts: [], automation: [] }
  const midi = (id: "drums" | "bass" | "keys" | "melody", program: number, gain_db: number, reverb: number, first: number): MidiTrack => ({
    ...base, id, name: track(id), kind: "midi", role: id === "drums" || id === "bass" ? id : "other", gain_db, sends: reverb > 0 ? { reverb } : {}, transpose: 0, velocity_offset: 0,
    delay_ms: 0, parts: [], instrument: { soundfont: "builtin", bank: 0, program, drums: id === "drums", drum_map: "gm" },
    slots: Object.fromEntries(PAD_ROWS.map((slot, i) => [slot, PAD_PIECES[first + i]])),
  })
  const file: AudioTrack = { ...base, id: "file", name: track("file"), kind: "audio", role: "full", gain_db: 0, sends: {}, clips: [] }
  return {
    title, ppq: 480, bpm: 108, time_signature: "4/4", tempo_map: [{ tick: 0, bpm: 108 }], signature_map: [{ tick: 0, num: 4, den: 4 }], key: "A minor", chords: [], sections: [],
    patterns: Object.fromEntries(PAD_PIECES.map((id) => [id, { ...PIECES[id](), name: piece(id) }])),
    tracks: [midi("drums", 0, -3, 0.05, 0), midi("bass", 33, -3, 0, 3), midi("keys", 4, -8, 0.2, 6), midi("melody", 11, -5, 0.25, 9), file],
    master: { gain_db: 6, loudness_lufs: -14 }, lyrics: { ref: null }, score: { ref: null },
  }
}
