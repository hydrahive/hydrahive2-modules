// Synthwave: laufender Synthbass, Flächen, ein Arpeggio und eine Leadstimme.
//
// Selbst gebaut aus allgemein üblichen Mustern (Oktavbass in Sechzehnteln, zerlegte Dreiklänge). Kein Nachbau eines bestimmten
// Songs, nichts aus einer fremden MIDI-Datei. Die Schreibweise steht in notation.ts.
import type { Template } from "./build"

const PULSE = "1.11 1.11 1.11 1.11"
const OCTAVES = "1.81 1.81 1.81 1.88"
const PAD = "s--- ---- ---- ----"
const STABS = "X--. ..X- -... X-X-"
const ARP = "1.2. 3.4. 5.4. 3.2."

export const synthwave: Template = {
  bpm: 100, key: "A minor", master_db: 7,
  tracks: [
    { id: "drums", name: "Drums", part: "drums", program: 0, gain_db: -3, pan: 0, reverb: 0.12 },
    { id: "bass", name: "Synth Bass", part: "bass", low: 33, program: 38, gain_db: -3, pan: 0, reverb: 0 },
    { id: "pad", name: "Pad", part: "chords", low: 52, program: 89, gain_db: -3, pan: 0, reverb: 0.35 },
    { id: "arp", name: "Arpeggio", part: "chords", low: 64, program: 81, gain_db: -9, pan: 0.4, reverb: 0.3 },
    { id: "lead", name: "Lead", part: "melody", program: 80, gain_db: -9, pan: -0.15, reverb: 0.3 },
  ],
  sections: [
    { kind: "intro", chords: "Am F C G", play: { pad: PAD, arp: ARP } },
    { kind: "verse", chords: "Am F C G", times: 2, play: {
      drums: { beat: "pop", only: [36, 38, 42] }, bass: PULSE, pad: PAD,
      lead: "A4:6 C5:2 E5:8 | F5:4 E5:4 C5:8 | G4:6 C5:2 E5:8 | D5:12 -:4 | A4:6 C5:2 E5:8 | A5:4 G5:4 F5:8 | E5:6 D5:2 C5:8 | B4:12 -:4",
    } },
    { kind: "chorus", chords: "F G Am C", times: 2, play: {
      drums: { beat: "pop", fill: 5 }, bass: OCTAVES, pad: STABS, arp: ARP,
      lead: "A5:6! F5:2 C5:4 F5:4 | B5:6! G5:2 D5:8 | C6:8! B5:4 A5:4 | G5:12 E5:4 | A5:6! F5:2 A5:8 | B5:4 D6:4 B5:8 | C6:6! A5:2 E5:8 | G5:16",
    } },
    { kind: "outro", chords: "Am F Am Am", play: { bass: PAD.replace("s", "1"), pad: PAD, arp: ARP, lead: "E5:16 | C5:16 | A4:16 | -:16" } },
  ],
  fadeBars: 2,
}
