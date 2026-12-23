// Akkordnamen lesen, einheitlich schreiben und in Töne auflösen. Geschrieben wird international: „B“ ist der Ton unter C,
// „Bb“ der darunter. Das deutsche „H“ wird gelesen und als „B“ geschrieben. Reine Funktionen.
import { NO_CHORD } from "./arrange"

/** Grenze aus backend/song_model_midi.py, in Zeichen, nicht in UTF-16-Einheiten */
const MAX_NAME = 40

/** Halbtöne über dem Grundton. Reihenfolge wie im Akkord-Aufbau, die None steht als Sekunde. */
export const QUALITIES = {
  "": [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], dim: [0, 3, 6], aug: [0, 4, 8],
  sus2: [0, 2, 7], sus4: [0, 5, 7], 6: [0, 4, 7, 9], 9: [0, 4, 7, 10, 2],
} as const satisfies Record<string, readonly number[]>
export type Quality = `${keyof typeof QUALITIES}`

/** Andere Schreibweisen, klein geschrieben. „M“ und „M7“ stehen in `qualityOf`, weil dort die Größe zählt. */
const ALIASES: Record<string, Quality> = {
  maj: "", major: "", ma: "", dur: "", min: "m", minor: "m", mi: "m", moll: "m", "-": "m",
  dom7: "7", major7: "maj7", ma7: "maj7", j7: "maj7", "δ": "maj7", "δ7": "maj7",
  min7: "m7", minor7: "m7", mi7: "m7", moll7: "m7", "-7": "m7", "°": "dim", o: "dim", "+": "aug", sus: "sus4", maj6: "6",
}

const LETTERS = "CDEFGAB"
const NATURAL = [0, 2, 4, 5, 7, 9, 11]
/** Tonschritte im Notensystem je Halbton über dem Grundton: Die Terz von D heißt F#, nicht Gb. */
const STEPS = [0, 1, 1, 2, 2, 3, 4, 4, 4, 5, 6, 6]
const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"]
/** Übliche Schreibweise ohne Tonart */
const COMMON = ["C", "Db", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
const COMMON_MINOR = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "G#", "A", "Bb", "B"]

export interface Chord {
  root: string
  quality: Quality
  /** Basston, wenn er nicht der Grundton ist */
  bass: string | null
}

export interface ChordTones {
  /** Tonklassen 0–11 (0 = C), Grundton zuerst. Leer bei „N.C.“ */
  tones: number[]
  /** Tonklasse im Bass. Sie muss nicht zu `tones` gehören (F/G). */
  bass: number | null
}

/** Tonklasse 0–11 eines Tonnamens in unserer Schreibweise */
export const pitchClass = (note: string): number =>
  (NATURAL[LETTERS.indexOf(note[0])] + (note[1] === "#" ? 1 : note[1] === "b" ? 11 : 0)) % 12

function qualityOf(text: string): Quality | null {
  if (text === "M") return ""
  if (text === "M7") return "maj7"
  const lower = text.toLowerCase()
  if (Object.hasOwn(QUALITIES, lower)) return lower as Quality
  return Object.hasOwn(ALIASES, lower) ? ALIASES[lower] : null
}

const noteName = (letter: string, accidental: string): string =>
  (letter.toUpperCase() === "H" ? "B" : letter.toUpperCase()) + accidental

const isNoChord = (text: string) => /^(n\.?c\.?|nochord|keinakkord)$/i.test(text.replace(/\s/g, ""))

/** `null` bei „N.C.“ und bei Namen, die wir nicht kennen */
export function parseChord(text: string): Chord | null {
  const plain = text.replace(/\s/g, "").replaceAll("♯", "#").replaceAll("♭", "b")
  const [, letter, accidental, suffix, bassLetter, bassAccidental] =
    /^([A-H])([#b]?)([^/]*)(?:\/([A-H])([#b]?))?$/i.exec(plain) ?? []
  if (!letter || accidental === "B" || bassAccidental === "B") return null
  const quality = qualityOf(suffix.replace(/^-(?=(dur|moll|major|minor)$)/i, ""))
  if (quality === null) return null
  const root = noteName(letter, accidental)
  const bass = bassLetter ? noteName(bassLetter, bassAccidental) : null
  return { root, quality, bass: bass !== null && pitchClass(bass) !== pitchClass(root) ? bass : null }
}

export const formatChord = ({ root, quality, bass }: Chord): string => root + quality + (bass ? `/${bass}` : "")

/** Einheitliche Schreibweise. Unbekannte Namen bleiben, wie sie sind, nur auf die Länge des Formats gekürzt. */
export function chordName(text: string): string {
  if (isNoChord(text)) return NO_CHORD
  const chord = parseChord(text)
  return chord ? formatChord(chord) : [...text.replace(/\s+/g, " ").trim()].slice(0, MAX_NAME).join("").trim()
}

/** Töne eines Akkords, `null` bei unbekannten Namen */
export function chordTones(name: string): ChordTones | null {
  if (isNoChord(name)) return { tones: [], bass: null }
  const chord = parseChord(name)
  if (!chord) return null
  const root = pitchClass(chord.root)
  return { tones: QUALITIES[chord.quality].map((n) => (root + n) % 12), bass: chord.bass ? pitchClass(chord.bass) : root }
}

/**
 * Name eines Akkords aus Tonklassen. Töne der Tonart (`key`, z. B. „D minor“) heißen wie in der Tonart, andere wie üblich.
 * Ein Basston aus dem Akkord richtet sich nach dem Grundton: D/F#, Cm/Eb.
 */
export function spellChord(root: number, quality: Quality, bass: number, key: string | null): string {
  const name = keySpelling(root, key) ?? (quality.startsWith("m") && quality !== "maj7" ? COMMON_MINOR : quality === "dim" ? SHARPS : COMMON)[root]
  if (bass === root) return name + quality
  const inChord = (QUALITIES[quality] as readonly number[]).includes((bass - root + 12) % 12)
  return formatChord({ root: name, quality, bass: (inChord ? noteAbove(name, bass) : null) ?? keySpelling(bass, key) ?? COMMON[bass] })
}

/** `null`, wenn der Ton nicht zur Tonart gehört oder die Tonart unbekannt ist */
function keySpelling(pitch: number, key: string | null): string | null {
  const tonic = key === null ? null : parseChord(key)
  if (!tonic || (tonic.quality !== "" && tonic.quality !== "m")) return null
  const major = (pitchClass(tonic.root) + (tonic.quality === "m" ? 3 : 0)) % 12
  if (!NATURAL.includes((pitch - major + 12) % 12)) return null
  /** Kreuze im Quintenzirkel, ab 7 sind es Bs. Bei 6 entscheidet, wie die Tonart geschrieben ist. */
  const fifths = (major * 7) % 12
  return (fifths < 6 || (fifths === 6 && !tonic.root.endsWith("b")) ? SHARPS : FLATS)[pitch]
}

function noteAbove(root: string, pitch: number): string | null {
  const step = (LETTERS.indexOf(root[0]) + STEPS[(pitch - pitchClass(root) + 12) % 12]) % 7
  const off = (pitch - NATURAL[step] + 12) % 12
  return off === 0 ? LETTERS[step] : off === 1 ? `${LETTERS[step]}#` : off === 11 ? `${LETTERS[step]}b` : null
}
