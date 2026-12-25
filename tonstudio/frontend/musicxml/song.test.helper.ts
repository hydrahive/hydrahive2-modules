// Von Hand gebaute MusicXML-Dateien für Tests. Nichts davon stammt aus einer fremden Partitur.
import { readXml } from "./xmlRead"
import { musicXmlToSong } from "./toSong"

export const note = (step: string, octave: number, duration: number, more = "", alter = 0): string =>
  `<note><pitch><step>${step}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${octave}</octave></pitch><duration>${duration}</duration>${more}</note>`
export const rest = (duration: number): string => `<note><rest/><duration>${duration}</duration></note>`
/** Takte einer Stimme. Der erste bekommt vier Schritte je Viertel und 4/4, wenn er nichts anderes sagt. */
export const part = (measures: readonly string[], id = "P1"): string =>
  `<part id="${id}">${measures.map((m, i) => (m.startsWith("<measure") ? m : `<measure number="${i + 1}">${i === 0 && !m.includes("<divisions>") ? "<attributes><divisions>4</divisions></attributes>" : ""}${m}</measure>`)).join("")}</part>`
export const score = (parts: string, list = '<score-part id="P1"><part-name>Flöte</part-name></score-part>', head = ""): string =>
  `<?xml version="1.0"?><score-partwise version="4.0">${head}<part-list>${list}</part-list>${parts}</score-partwise>`
export const read = (xml: string, fileName = "probe.musicxml") => musicXmlToSong(readXml(xml), fileName)
/** Eine Stimme aus Takten, als Noten */
export const notesOf = (...measures: string[]) => Object.values(read(score(part(measures))).song.patterns)[0].notes
