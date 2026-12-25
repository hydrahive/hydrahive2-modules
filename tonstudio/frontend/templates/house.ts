// House: durchgehende Bassdrum, Bass neben dem Schlag, gestoßene Klavierakkorde.
//
// Selbst gebaut aus allgemein üblichen Mustern (vier auf den Boden, Offbeat-Bass, synkopierte Akkorde). Kein Nachbau eines
// bestimmten Songs, nichts aus einer fremden MIDI-Datei. Die Schreibweise steht in notation.ts.
import type { Template } from "./build"

const OFFBEAT = "..1- ..1- ..1- ..1-"
const ROLLING = "..1- .11. ..8- .15."
const STABS = "X..X ..X. .X.. X..."
const SPARSE = "s... ..s. .... ...."
const PAD = "s--- ---- ---- ----"

export const house: Template = {
  bpm: 122, key: "G minor", swing: 0.15, master_db: 7,
  tracks: [
    { id: "drums", name: "Drums", part: "drums", program: 0, gain_db: -5, pan: 0, reverb: 0.05 },
    { id: "bass", name: "Bass", part: "bass", low: 31, program: 39, gain_db: -5, pan: 0, reverb: 0 },
    { id: "piano", name: "Piano", part: "chords", low: 58, program: 1, gain_db: -5, pan: -0.2, reverb: 0.2 },
    { id: "pad", name: "Pad", part: "chords", low: 55, program: 90, gain_db: -5, pan: 0.2, reverb: 0.35 },
    { id: "hook", name: "Hook", part: "melody", program: 11, gain_db: -3, pan: 0.3, reverb: 0.3 },
  ],
  sections: [
    { kind: "intro", chords: "Gm7 Gm7 Eb Eb", play: { drums: { beat: "house", only: [36, 42], fill: 2 }, pad: PAD } },
    { kind: "verse", chords: "Gm7 Bb Eb F", times: 2, play: {
      drums: { beat: "house" }, bass: OFFBEAT, piano: SPARSE, pad: PAD,
      hook: "-:4 G4:2 Bb4:2 D5:8 | -:16 | -:4 G4:2 Bb4:2 Eb5:8 | D5:4 C5:4 A4:8",
    } },
    { kind: "chorus", chords: "Eb F Gm7 Bb", times: 2, play: {
      drums: { beat: "house", fill: 9 }, bass: ROLLING, piano: STABS, pad: PAD,
      hook: "G5:3! G5:3 F5:2 Eb5:4 G5:4 | A5:3! A5:3 G5:2 F5:8 | Bb5:3! A5:3 G5:2 D5:8 | F5:3! D5:3 F5:2 Bb5:8",
    } },
    { kind: "outro", chords: "Gm7 Gm7 Gm7 Gm7", play: { drums: { beat: "house", only: [36, 42] }, bass: OFFBEAT, pad: PAD } },
  ],
}
