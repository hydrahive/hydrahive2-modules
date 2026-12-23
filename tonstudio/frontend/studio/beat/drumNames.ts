// Namen der Schlagzeug-Klänge nach General MIDI, Deutsch und Englisch.
import { pitchName } from "../piano/roll"

export const FIRST_DRUM = 35
/** Ab Tonhöhe 35 in der Reihenfolge der Norm */
const DRUMS = `Bassdrum 2|Bass drum 2
Bassdrum|Bass drum
Rimshot|Side stick
Snare|Snare
Händeklatschen|Hand clap
Snare 2|Snare 2
Standtom tief|Low floor tom
Hi-Hat geschlossen|Closed hi-hat
Standtom hoch|High floor tom
Hi-Hat getreten|Pedal hi-hat
Tom tief|Low tom
Hi-Hat offen|Open hi-hat
Tom mitteltief|Low-mid tom
Tom mittelhoch|Hi-mid tom
Crash-Becken|Crash cymbal
Tom hoch|High tom
Ride-Becken|Ride cymbal
China-Becken|Chinese cymbal
Ride-Glocke|Ride bell
Tamburin|Tambourine
Splash-Becken|Splash cymbal
Kuhglocke|Cowbell
Crash-Becken 2|Crash cymbal 2
Vibraslap|Vibraslap
Ride-Becken 2|Ride cymbal 2
Bongo hoch|High bongo
Bongo tief|Low bongo
Conga gedämpft|Mute high conga
Conga hoch|Open high conga
Conga tief|Low conga
Timbale hoch|High timbale
Timbale tief|Low timbale
Agogo hoch|High agogo
Agogo tief|Low agogo
Cabasa|Cabasa
Maracas|Maracas
Pfeife kurz|Short whistle
Pfeife lang|Long whistle
Guiro kurz|Short guiro
Guiro lang|Long guiro
Claves|Claves
Holzblock hoch|High wood block
Holzblock tief|Low wood block
Cuica gedämpft|Mute cuica
Cuica offen|Open cuica
Triangel gedämpft|Mute triangle
Triangel offen|Open triangle`.split("\n").map((line) => line.split("|"))
export const LAST_DRUM = FIRST_DRUM + DRUMS.length - 1

/** Name einer Zeile. Klänge ohne Namen und Zeilen anderer Instrumente heißen nach ihrem Ton. */
export const rowName = (pitch: number, drums: boolean, language: string): string =>
  (drums ? DRUMS[pitch - FIRST_DRUM]?.[language.startsWith("de") ? 0 : 1] : undefined) ?? pitchName(pitch)
