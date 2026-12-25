// Rock-Trio: Schlagzeug, Bass und verzerrte Gitarre, darüber eine Leadgitarre.
//
// Selbst gebaut aus allgemein üblichen Mustern (Achtelbass, Powerchord-Rhythmus, Pentatonik). Kein Nachbau eines bestimmten Songs,
// nichts aus einer fremden MIDI-Datei. Die Schreibweise steht in notation.ts.
import type { Template } from "./build"

const EIGHTHS = "1.1. 1.1. 1.1. 1.1."
const DRIVE = "1.1. 1.8. 1.1. 5.8."
/** Abgestoppte Achtel in der Strophe, lange Akkorde im Refrain */
const MUTED = "X.s. s.X. s.s. X.s."
const WIDE = "X--- --X- ---- X-X-"

export const rock: Template = {
  bpm: 124, key: "E minor", master_db: 9,
  tracks: [
    { id: "drums", name: "Drums", part: "drums", program: 0, gain_db: -3, pan: 0, reverb: 0.08 },
    { id: "bass", name: "Bass", part: "bass", low: 28, program: 34, gain_db: -3, pan: 0, reverb: 0 },
    { id: "guitar", name: "Guitar", part: "chords", low: 52, program: 29, gain_db: -12, pan: -0.35, reverb: 0.1 },
    { id: "lead", name: "Lead", part: "melody", program: 30, gain_db: -8, pan: 0.3, reverb: 0.22 },
  ],
  sections: [
    { kind: "intro", chords: "Em G D Em", play: { drums: { beat: "rock", only: [42, 36], fill: 3 }, guitar: MUTED } },
    { kind: "verse", chords: "Em G D Em", times: 2, play: {
      drums: { beat: "rock" }, bass: EIGHTHS, guitar: MUTED,
      lead: "-:8 B4:2 D5:2 E5:4 | D5:6 B4:2 G4:8 | -:8 A4:2 B4:2 D5:4 | B4:12 -:4 | -:8 B4:2 D5:2 E5:4 | G5:6 E5:2 D5:8 | A4:4 B4:2 D5:2 F#5:4 D5:4 | E5:12 -:4",
    } },
    { kind: "chorus", chords: "C G D Em", times: 2, play: {
      drums: { beat: "rock", fill: 11 }, bass: DRIVE, guitar: WIDE,
      lead: "E5:6! G5:6 E5:4 | D5:8 B4:4 D5:4 | F#5:6! A5:6 F#5:4 | G5:8 E5:8 | E5:6! G5:6 C6:4 | B5:8 G5:4 D5:4 | A5:6! F#5:6 D5:4 | E5:16",
    } },
    { kind: "outro", chords: "C D Em Em", play: { drums: { beat: "rock" }, bass: EIGHTHS, guitar: WIDE, lead: "E5:8 G5:8 | F#5:8 D5:8 | E5:16 | E5:12 -:4" } },
  ],
}
