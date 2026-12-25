// Fehler beim MusicXML-Import mit festem Code. Die Texte liegen hier, damit sie erst mit dem Import geladen werden (wie midi/errors.ts).
type Params = Record<string, number>
const n = (value: number | undefined, language: string) => (value ?? 0).toLocaleString(language)

const de = {
  empty: () => "Die Datei ist leer.",
  too_big: (p: Params) => `Die Datei ist zu groß (höchstens ${n(p.limit, "de")} MB, entpackt gezählt).`,
  not_musicxml: () => "Das ist keine MusicXML-Datei. Unterstützt werden .musicxml, .xml und .mxl.",
  damaged: () => "Die MusicXML-Datei ist beschädigt oder unvollständig. Es wurde nichts angelegt.",
  encoding: () => "Der Zeichensatz der Datei wird nicht unterstützt. Speichere sie als UTF-8.",
  external: () => "Die Datei verweist auf fremde Dateien oder enthält eigene Ersetzungen. Das ist unsicher und wird nicht geöffnet.",
  too_complex: () => "Die Datei ist zu groß oder zu verschachtelt für einen Song. Es wurde nichts angelegt.",
  timewise: () => "Diese Datei ist taktweise aufgebaut (score-timewise). Speichere sie im Notenprogramm als „partwise“, das ist dort üblich.",
  archive: () => "Das .mxl-Archiv ist beschädigt oder ungewöhnlich aufgebaut. Es wurde nichts angelegt.",
  archive_encrypted: () => "Das .mxl-Archiv ist verschlüsselt.",
  archive_unsupported: () => "Das .mxl-Archiv benutzt ein Verfahren, das nicht unterstützt wird.",
  archive_path: () => "Das .mxl-Archiv enthält unsichere Dateinamen und wird nicht geöffnet.",
  no_notes: () => "Die Datei enthält keine Noten.",
  too_long: () => "Das Stück ist zu lang für einen Song.",
  too_many_repeats: (p: Params) => `Mit allen Wiederholungen hat das Stück mehr als ${n(p.limit, "de")} Takte.`,
  too_many_tracks: (p: Params) => `Die Datei hat ${n(p.count, "de")} Stimmen, ein Song fasst höchstens ${n(p.limit, "de")} Spuren.`,
  too_many_notes: (p: Params) => `Die Datei ergibt ${n(p.count, "de")} Noten, ein Song fasst höchstens ${n(p.limit, "de")}.`,
  too_many_points: (p: Params) => `Die Datei ergibt zu viele Akkorde, Tempo- oder Taktwechsel, ein Song fasst höchstens ${n(p.limit, "de")}.`,
}
export type MusicXmlErrorCode = keyof typeof de

const en: Record<MusicXmlErrorCode, (p: Params) => string> = {
  empty: () => "The file is empty.",
  too_big: (p) => `The file is too large (${n(p.limit, "en")} MB at most, counted unpacked).`,
  not_musicxml: () => "This is not a MusicXML file. Supported are .musicxml, .xml and .mxl.",
  damaged: () => "The MusicXML file is damaged or incomplete. Nothing was created.",
  encoding: () => "The character set of the file is not supported. Save it as UTF-8.",
  external: () => "The file refers to other files or defines its own replacements. This is unsafe and will not be opened.",
  too_complex: () => "The file is too large or too deeply nested for a song. Nothing was created.",
  timewise: () => "This file is arranged by measure (score-timewise). Save it as “partwise” in your notation program, which is the usual form.",
  archive: () => "The .mxl archive is damaged or has an unusual structure. Nothing was created.",
  archive_encrypted: () => "The .mxl archive is encrypted.",
  archive_unsupported: () => "The .mxl archive uses a method that is not supported.",
  archive_path: () => "The .mxl archive contains unsafe file names and will not be opened.",
  no_notes: () => "The file contains no notes.",
  too_long: () => "The piece is too long for a song.",
  too_many_repeats: (p) => `With all repeats the piece has more than ${n(p.limit, "en")} bars.`,
  too_many_tracks: (p) => `The file has ${n(p.count, "en")} parts, a song holds ${n(p.limit, "en")} tracks at most.`,
  too_many_notes: (p) => `The file results in ${n(p.count, "en")} notes, a song holds ${n(p.limit, "en")} at most.`,
  too_many_points: (p) => `The file results in too many chords, tempo or time signature changes, a song holds ${n(p.limit, "en")} at most.`,
}

export class MusicXmlError extends Error {
  readonly code: MusicXmlErrorCode
  readonly params: Params
  constructor(code: MusicXmlErrorCode, params: Params = {}, cause?: unknown) {
    super(de[code](params), { cause })
    this.name = "MusicXmlError"
    this.code = code
    this.params = params
  }
}

export const musicXmlErrorText = ({ code, params }: MusicXmlError, language: string): string => (language.startsWith("de") ? de : en)[code](params)
