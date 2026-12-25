// Hip-Hop (Boom Bap): schwerer Beat mit Swing, runder Bass, E-Piano mit Septakkorden und eine sparsame Melodie.
//
// Selbst gebaut aus allgemein üblichen Mustern (Boom-Bap-Beat, Mollfolge mit Septimen). Kein Nachbau eines bestimmten Songs,
// nichts aus einer fremden MIDI-Datei. Die Schreibweise steht in notation.ts.
import type { Template } from "./build"

const LAZY = "1--. ...1 ..1- ...."
const BUSY = "1--1 ..5. ..1- .8.5"
const KEYS = "x--- --.. ..s- ----"
const CHOPS = "X-.. x-.X -... x-x-"
const LONG = "s--- ---- ---- ----"

export const hiphop: Template = {
  bpm: 90, key: "D minor", swing: 0.35, master_db: 7,
  tracks: [
    { id: "drums", name: "Drums", part: "drums", program: 0, gain_db: -3, pan: 0, reverb: 0.04 },
    { id: "bass", name: "Bass", part: "bass", low: 29, program: 32, gain_db: -3, pan: 0, reverb: 0 },
    { id: "keys", name: "E-Piano", part: "chords", low: 53, program: 4, gain_db: -10, pan: -0.2, reverb: 0.15 },
    { id: "strings", name: "Strings", part: "chords", low: 65, program: 48, gain_db: -9, pan: 0.3, reverb: 0.3 },
    { id: "melody", name: "Vibraphone", part: "melody", program: 11, gain_db: -3, pan: 0.2, reverb: 0.25 },
  ],
  sections: [
    { kind: "intro", chords: "Dm7 Bbmaj7 Gm7 Am7", play: { drums: { beat: "boom_bap", only: [42, 46], fill: 4 }, keys: KEYS } },
    { kind: "verse", chords: "Dm7 Bbmaj7 Gm7 Am7", times: 2, play: {
      drums: { beat: "boom_bap" }, bass: LAZY, keys: KEYS,
      melody: "-:8 A4:2 D5:2 F5:4 | -:16 | -:8 Bb4:2 D5:2 F5:4 | E5:4 C5:4 -:8",
    } },
    { kind: "chorus", chords: "Gm7 Am7 Bbmaj7 C", times: 2, play: {
      drums: { beat: "boom_bap", fill: 12 }, bass: BUSY, keys: CHOPS, strings: LONG,
      melody: "D5:3! F5:3 G5:2 F5:4 D5:4 | E5:3! G5:3 A5:2 G5:8 | A5:3! F5:3 D5:2 F5:8 | G5:6 E5:2 C5:8",
    } },
    { kind: "outro", chords: "Dm7 Bbmaj7 Dm7 Dm7", play: { drums: { beat: "boom_bap" }, bass: LAZY, keys: KEYS, melody: "D5:8 A4:8 | F5:8 D5:8 | A4:16 | -:16" } },
  ],
  fadeBars: 2,
}
