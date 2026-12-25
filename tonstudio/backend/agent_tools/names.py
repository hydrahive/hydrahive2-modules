"""Namen für Töne und Klänge, gleich wie in der Oberfläche (frontend/midi/gm.ts und studio/beat/drumNames.ts, ein Test vergleicht sie)."""
from __future__ import annotations

GM_NAMES = """Acoustic Grand Piano|Bright Acoustic Piano|Electric Grand Piano|Honky-tonk Piano|Electric Piano 1|Electric Piano 2|Harpsichord|Clavinet
Celesta|Glockenspiel|Music Box|Vibraphone|Marimba|Xylophone|Tubular Bells|Dulcimer
Drawbar Organ|Percussive Organ|Rock Organ|Church Organ|Reed Organ|Accordion|Harmonica|Tango Accordion
Acoustic Guitar (nylon)|Acoustic Guitar (steel)|Electric Guitar (jazz)|Electric Guitar (clean)|Electric Guitar (muted)|Overdriven Guitar|Distortion Guitar|Guitar Harmonics
Acoustic Bass|Electric Bass (finger)|Electric Bass (pick)|Fretless Bass|Slap Bass 1|Slap Bass 2|Synth Bass 1|Synth Bass 2
Violin|Viola|Cello|Contrabass|Tremolo Strings|Pizzicato Strings|Orchestral Harp|Timpani
String Ensemble 1|String Ensemble 2|Synth Strings 1|Synth Strings 2|Choir Aahs|Voice Oohs|Synth Voice|Orchestra Hit
Trumpet|Trombone|Tuba|Muted Trumpet|French Horn|Brass Section|Synth Brass 1|Synth Brass 2
Soprano Sax|Alto Sax|Tenor Sax|Baritone Sax|Oboe|English Horn|Bassoon|Clarinet
Piccolo|Flute|Recorder|Pan Flute|Blown Bottle|Shakuhachi|Whistle|Ocarina
Lead 1 (square)|Lead 2 (sawtooth)|Lead 3 (calliope)|Lead 4 (chiff)|Lead 5 (charang)|Lead 6 (voice)|Lead 7 (fifths)|Lead 8 (bass + lead)
Pad 1 (new age)|Pad 2 (warm)|Pad 3 (polysynth)|Pad 4 (choir)|Pad 5 (bowed)|Pad 6 (metallic)|Pad 7 (halo)|Pad 8 (sweep)
FX 1 (rain)|FX 2 (soundtrack)|FX 3 (crystal)|FX 4 (atmosphere)|FX 5 (brightness)|FX 6 (goblins)|FX 7 (echoes)|FX 8 (sci-fi)
Sitar|Banjo|Shamisen|Koto|Kalimba|Bagpipe|Fiddle|Shanai
Tinkle Bell|Agogo|Steel Drums|Woodblock|Taiko Drum|Melodic Tom|Synth Drum|Reverse Cymbal
Guitar Fret Noise|Breath Noise|Seashore|Bird Tweet|Telephone Ring|Helicopter|Applause|Gunshot""".replace("\n", "|").split("|")

FIRST_DRUM = 35
DRUMS = """Bassdrum 2|Bassdrum|Rimshot|Snare|Händeklatschen|Snare 2
Standtom tief|Hi-Hat geschlossen|Standtom hoch|Hi-Hat getreten|Tom tief|Hi-Hat offen
Tom mitteltief|Tom mittelhoch|Crash-Becken|Tom hoch|Ride-Becken|China-Becken
Ride-Glocke|Tamburin|Splash-Becken|Kuhglocke|Crash-Becken 2|Vibraslap
Ride-Becken 2|Bongo hoch|Bongo tief|Conga gedämpft|Conga hoch|Conga tief
Timbale hoch|Timbale tief|Agogo hoch|Agogo tief|Cabasa|Maracas
Pfeife kurz|Pfeife lang|Guiro kurz|Guiro lang|Claves|Holzblock hoch
Holzblock tief|Cuica gedämpft|Cuica offen|Triangel gedämpft|Triangel offen""".replace("\n", "|").split("|")

_TONES = ("C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B")


def pitch_name(pitch: int) -> str:
    """C4 ist das eingestrichene c (MIDI 60)."""
    return f"{_TONES[pitch % 12]}{pitch // 12 - 1}"


def sound_name(pitch: int, drums: bool) -> str:
    if drums and 0 <= pitch - FIRST_DRUM < len(DRUMS):
        return DRUMS[pitch - FIRST_DRUM]
    return pitch_name(pitch)
