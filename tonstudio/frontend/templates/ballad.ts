// Pop-Ballade: Klavier, Streicher und eine ruhige Melodie, das Schlagzeug kommt erst im Refrain ganz dazu.
//
// Selbst gebaut aus allgemein üblichen Mustern (zerlegte Klavierakkorde, absteigender Bass). Kein Nachbau eines bestimmten Songs,
// nichts aus einer fremden MIDI-Datei. Die Schreibweise steht in notation.ts.
import type { Template } from "./build"

const BROKEN = "1-2- 3-2- 4-3- 2-3-"
const FULL = "X--- x--- X--- x-x-"
const LONG = "s--- ---- ---- ----"
const ROOTS = "1--- ---- 1--- ----"
const MOVING = "1--- --1- 5--- 1-5-"

export const ballad: Template = {
  bpm: 72, key: "C major", master_db: 10,
  tracks: [
    { id: "drums", name: "Drums", part: "drums", program: 0, gain_db: -6, pan: 0, reverb: 0.2 },
    { id: "bass", name: "Bass", part: "bass", low: 31, program: 33, gain_db: -6, pan: 0, reverb: 0 },
    { id: "piano", name: "Piano", part: "chords", low: 55, program: 0, gain_db: -6, pan: -0.15, reverb: 0.25 },
    { id: "strings", name: "Strings", part: "chords", low: 60, program: 48, gain_db: -8, pan: 0.25, reverb: 0.4 },
    { id: "melody", name: "Melody", part: "melody", program: 73, gain_db: -7, pan: 0.05, reverb: 0.35 },
  ],
  sections: [
    { kind: "intro", chords: "C G/B Am F", play: { piano: BROKEN } },
    { kind: "verse", chords: "C G/B Am F", times: 2, play: {
      drums: { beat: "pop", only: [42] }, bass: ROOTS, piano: BROKEN,
      melody: "E4:4 G4:4 E4:8 | D4:6 E4:2 D4:8 | C4:4 E4:4 A4:8 | G4:4 F4:4 E4:4 -:4 | E4:4 G4:4 C5:8 | B4:6 A4:2 G4:8 | A4:4 B4:4 C5:8 | A4:12 -:4",
    } },
    { kind: "chorus", chords: "F G Em Am F G C C", play: {
      drums: { beat: "pop", only: [36, 38, 42, 54], fill: 8 }, bass: MOVING, piano: FULL, strings: LONG,
      melody: "C5:6! A4:2 C5:8 | D5:6! B4:2 D5:8 | E5:8! B4:4 G4:4 | C5:12 -:4 | C5:6! D5:2 F5:8 | E5:4 D5:4 B4:8 | C5:16 | -:16",
    } },
    { kind: "outro", chords: "F G C C", play: { bass: ROOTS, piano: BROKEN, strings: LONG, melody: "A4:8 C5:8 | B4:8 G4:8 | C5:16 | -:16" } },
  ],
}
