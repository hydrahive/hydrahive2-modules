// Einzelne Angaben aus MusicXML in unsere Werte übersetzen. Zahlen in fremden Dateien können alles sein. Reine Funktionen.
import { pitchClass, spellChord, type Quality } from "../edit/chordNames"
import { NO_CHORD } from "../edit/arrange"
import { child, textIn, type XmlNode } from "./xmlRead"

/** Zahl in den Grenzen, sonst `null`. Nur gewöhnliche Schreibweise, kein `0x10` oder `1e9`. */
export function numberOf(text: string, low: number, high: number): number | null {
  if (!/^\s*[+-]?(?:\d{1,12}(?:\.\d{0,12})?|\.\d{1,12})\s*$/.test(text)) return null
  const value = Number(text)
  return value >= low && value <= high ? value : null
}
export const wholeOf = (text: string, low: number, high: number): number | null => {
  const value = numberOf(text, low, high)
  return value !== null && Number.isInteger(value) ? value : null
}

// Nachgeschlagen wird mit Fremdtext, darum Maps: In einem Objekt gäbe es auch „constructor“.
const NATURAL: ReadonlyMap<string, number> = new Map([["C", 0], ["D", 2], ["E", 4], ["F", 5], ["G", 7], ["A", 9], ["B", 11]])
/** Tonhöhe mit Bruchteilen bei Vierteltönen, `null`: unlesbar */
export function pitchOf(node: XmlNode): number | null {
  const step = NATURAL.get(textIn(node, "step")), octave = wholeOf(textIn(node, "octave"), -2, 12), alter = textIn(node, "alter") === "" ? 0 : numberOf(textIn(node, "alter"), -4, 4)
  return step === undefined || octave === null || alter === null ? null : step + alter + (octave + 1) * 12
}

const MAJOR = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"]
const MINOR = ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"]
/** „D minor“ wie beim MIDI-Import. `shift`: Halbtöne, um die die Stimme klingend höher steht. */
export function tonalityName(node: XmlNode, shift: number): string | null {
  const written = wholeOf(textIn(node, "fifths"), -7, 7)
  if (written === null) return null
  let fifths = written + ((((shift * 7) % 12) + 12) % 12)
  while (fifths > 7 || (shift !== 0 && fifths > 6)) fifths -= 12
  const minor = textIn(node, "mode") === "minor"
  return `${(minor ? MINOR : MAJOR)[fifths + 7]} ${minor ? "minor" : "major"}`
}

const KINDS: Record<string, Quality> = {
  major: "", minor: "m", dominant: "7", "major-seventh": "maj7", "minor-seventh": "m7", diminished: "dim", augmented: "aug", "suspended-second": "sus2", "suspended-fourth": "sus4", "major-sixth": "6", "dominant-ninth": "9",
}
const chordNote = (node: XmlNode | undefined, tag: string): string | null => {
  const step = textIn(node, `${tag}-step`), alter = textIn(node, `${tag}-alter`) || "0"
  return NATURAL.has(step) && ["-1", "0", "1"].includes(alter) ? step + (alter === "1" ? "#" : alter === "-1" ? "b" : "") : null
}
/** Akkordname in unserer Schreibweise, `null`: Den kennen wir nicht. `shift` wie bei der Tonart: Im Song steht, was klingt. */
export function chordName(node: XmlNode, shift: number): string | null {
  const kind = textIn(node, "kind")
  if (kind === "none") return NO_CHORD
  const root = chordNote(child(node, "root"), "root"), quality = Object.hasOwn(KINDS, kind) ? KINDS[kind] : null, low = child(node, "bass"), bass = low ? chordNote(low, "bass") : ""
  if (root === null || quality === null || bass === null || child(node, "degree")) return null
  if (shift % 12 !== 0) {
    const sounding = (note: string) => (((pitchClass(note) + shift) % 12) + 12) % 12
    return spellChord(sounding(root), quality, sounding(bass || root), null)
  }
  return `${root}${quality}${bass && bass !== root ? `/${bass}` : ""}`
}

const QUARTERS: ReadonlyMap<string, number> = new Map([["long", 16], ["breve", 8], ["whole", 4], ["half", 2], ["quarter", 1], ["eighth", 0.5], ["16th", 0.25], ["32nd", 0.125], ["64th", 0.0625]])
/** Viertel je Minute aus einer Metronom-Angabe, `null`: keine Zahl oder Notenwert gegen Notenwert */
export function metronomeBpm(node: XmlNode): number | null {
  const units = node.children.filter((c) => c.name === "beat-unit"), unit = QUARTERS.get(units[0]?.text ?? ""), dots = node.children.filter((c) => c.name === "beat-unit-dot").length
  const perMinute = numberOf(/\d+(?:[.,]\d+)?/.exec(textIn(node, "per-minute"))?.[0].replace(",", ".") ?? "", 1, 10_000)
  return units.length !== 1 || unit === undefined || perMinute === null || dots > 3 ? null : perMinute * unit * (2 - 0.5 ** dots)
}

/** Anschlag zu Lautstärke-Zeichen, wie Notenprogramme sie spielen */
export const DYNAMICS: Record<string, number> = { pppp: 10, ppp: 20, pp: 33, p: 49, mp: 64, mf: 80, f: 96, ff: 112, fff: 122, ffff: 127, fp: 96, sf: 112, sfz: 112, fz: 112, rf: 104, rfz: 104, sfp: 112, sffz: 120 }
export const DEFAULT_VELOCITY = 90
/** `dynamics="…"` zählt in Prozent von 90. */
export const percentVelocity = (text: string): number | null => {
  const percent = numberOf(text, 0, 1000)
  return percent === null ? null : Math.min(127, Math.max(1, Math.round(percent * 0.9)))
}
