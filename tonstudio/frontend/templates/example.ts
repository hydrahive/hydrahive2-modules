// Beispielsong: 36 Takte bei 112 BPM, rund 77 Sekunden. Er wächst von Klavier und Fläche bis zum letzten Refrain mit allen
// Spuren, wird davor in der Bridge noch einmal klein und blendet am Ende aus.
//
// Selbst gebaut aus allgemein üblichen Mustern (Folge I–V–vi–IV und Verwandte, Achtelbass, zerlegte Akkorde). Kein Nachbau eines
// bestimmten Songs, nichts aus einer fremden MIDI-Datei. Die Schreibweise steht in notation.ts.
import type { Template } from "./build"

const BROKEN = "1.3. 2.4. 3.5. 4.2."
const PUSH = "X--X --x- X--- x-x-"
const CHOP = ".... x... .... x.x."
const LONG = "s--- ---- ---- ----"
const HELD = "1--- ---- ---- ----"
const STEADY = "1.1. 1.1. 1.1. 1.5."
const DRIVE = "1.18 ..1. 5.18 ..35"
/** Die Hauptmelodie. Im letzten Refrain spielt sie eine zweite Spur höher mit. */
const HOOK = "F#5:6! A5:2 D5:8 | E5:6! F#5:2 A5:8 | B5:6! A5:2 F#5:8 | G5:4 F#5:4 E5:4 D5:4"
const HOOK_END = "F#5:6! A5:2 D5:8 | E5:6! F#5:2 A5:8 | B5:6! C#6:2 D6:8 | B5:4 A5:4 G5:8"

export const example: Template = {
  bpm: 112, key: "D major",
  tracks: [
    { id: "drums", name: "Drums", part: "drums", program: 0, gain_db: -3, pan: 0, reverb: 0.1 },
    { id: "bass", name: "Bass", part: "bass", low: 28, program: 33, gain_db: -4, pan: 0, reverb: 0 },
    { id: "piano", name: "Piano", part: "chords", low: 54, program: 0, gain_db: -8, pan: -0.2, reverb: 0.2 },
    { id: "guitar", name: "Guitar", part: "chords", low: 57, program: 27, gain_db: -12, pan: 0.4, reverb: 0.15 },
    { id: "strings", name: "Strings", part: "chords", low: 62, program: 48, gain_db: -14, pan: 0.15, reverb: 0.4 },
    { id: "lead", name: "Lead", part: "melody", program: 80, gain_db: -10, pan: 0.05, reverb: 0.3 },
    { id: "bells", name: "Bells", part: "melody", program: 9, gain_db: -15, pan: -0.35, reverb: 0.4 },
  ],
  sections: [
    { kind: "intro", chords: "D A Bm G", play: { piano: BROKEN, strings: LONG, drums: { beat: "pop", only: [42, 54], fill: 6 } } },
    { kind: "verse", chords: "Bm G D A", times: 2, play: {
      drums: { beat: "rock", only: [36, 38, 42], fill: 2 }, bass: STEADY, piano: BROKEN,
      lead: "F#4:4 B4:4 D5:8 | B4:6 A4:2 G4:8 | F#4:4 A4:4 D5:8 | C#5:12 -:4 | F#4:4 B4:4 D5:8 | E5:4 D5:4 B4:8 | A4:4 D5:4 F#5:8 | E5:12 -:4",
    } },
    { kind: "prechorus", chords: "G A Bm A", play: {
      drums: { beat: "pop", fill: 7 }, bass: STEADY, piano: PUSH, strings: LONG, lead: "D5:8 B4:8 | E5:8 C#5:8 | F#5:8 D5:8 | A5:12! -:4",
    } },
    { kind: "chorus", chords: "D A Bm G", play: { drums: { beat: "pop", fill: 13 }, bass: DRIVE, piano: PUSH, guitar: CHOP, strings: LONG, lead: HOOK } },
    { kind: "bridge", chords: "Em Bm G A", play: {
      drums: { beat: "pop", only: [36, 42], fill: 21 }, bass: HELD, piano: BROKEN, bells: "B5:8 G5:8 | F#5:8 D5:8 | B5:8 D6:8 | C#6:8 E6:8",
    } },
    // Höhepunkt: alle Spuren, die Glocken gehen eine Terz bis Sexte über der Melodie mit
    { kind: "chorus", chords: "D A Bm G", times: 2, play: {
      drums: { beat: "pop", fill: 17 }, bass: DRIVE, piano: PUSH, guitar: CHOP, strings: LONG, lead: `${HOOK} | ${HOOK_END}`,
      bells: "D6:8 A5:8 | C#6:8 E6:8 | D6:8 F#5:8 | B5:8 G5:8 | D6:8 A5:8 | C#6:8 E6:8 | F#5:8 D6:8 | D6:8 B5:8",
    } },
    { kind: "outro", chords: "D A G D", play: { drums: { beat: "pop", only: [42, 54] }, bass: HELD, piano: BROKEN, strings: LONG, lead: "F#5:16 | E5:16 | D5:16 | D5:16" } },
  ],
  fadeBars: 3,
}
