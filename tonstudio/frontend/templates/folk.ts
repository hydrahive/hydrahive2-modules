// Akustik/Folk: gezupfte und geschlagene Gitarre, Kontrabass, leichtes Schlagzeug und eine Flöte.
//
// Selbst gebaut aus allgemein üblichen Mustern (Zupfmuster, Wechselbass, einfache Dur-Folge). Kein Nachbau eines bestimmten Songs,
// nichts aus einer fremden MIDI-Datei. Die Schreibweise steht in notation.ts.
import type { Template } from "./build"

const PICKED = "1.3. 2.4. 1.3. 2.3."
const STRUM = "X--- x-x- .-x- x-x-"
const ALTERNATE = "1--- .... 5--- ...."
const WALKING = "1--- 1-.. 5--- 3-5-"
const LONG = "s--- ---- ---- ----"

export const folk: Template = {
  bpm: 96, key: "G major", master_db: 12,
  tracks: [
    { id: "drums", name: "Percussion", part: "drums", program: 0, gain_db: -6, pan: 0.1, reverb: 0.12, velocity_offset: -15 },
    { id: "bass", name: "Upright Bass", part: "bass", low: 31, program: 32, gain_db: -5, pan: 0, reverb: 0.05 },
    { id: "guitar", name: "Guitar", part: "chords", low: 55, program: 25, gain_db: -6, pan: -0.25, reverb: 0.15 },
    { id: "accordion", name: "Accordion", part: "chords", low: 59, program: 21, gain_db: -4, pan: 0.35, reverb: 0.2 },
    { id: "flute", name: "Flute", part: "melody", program: 73, gain_db: -8, pan: 0.15, reverb: 0.3 },
  ],
  sections: [
    { kind: "intro", chords: "G C G D", play: { guitar: PICKED } },
    { kind: "verse", chords: "G C G D", times: 2, play: {
      drums: { beat: "pop", only: [54] }, bass: ALTERNATE, guitar: PICKED,
      flute: "D5:4 B4:4 G4:8 | C5:4 E5:4 G5:8 | D5:6 C5:2 B4:8 | A4:12 -:4 | D5:4 B4:4 G4:8 | E5:4 D5:4 C5:8 | B4:4 D5:4 G5:8 | F#5:12 -:4",
    } },
    { kind: "chorus", chords: "C D G Em C D G G", play: {
      drums: { beat: "pop", only: [36, 42, 54] }, bass: WALKING, guitar: STRUM, accordion: LONG,
      flute: "E5:6! G5:2 C6:8 | A5:6! F#5:2 D5:8 | B5:8! G5:4 D5:4 | G5:8 E5:8 | E5:6! G5:2 C6:8 | A5:4 B5:4 F#5:8 | G5:16 | -:16",
    } },
    { kind: "outro", chords: "C D G G", play: { bass: ALTERNATE, guitar: PICKED, flute: "E5:8 G5:8 | F#5:8 A5:8 | G5:16 | -:16" } },
  ],
}
