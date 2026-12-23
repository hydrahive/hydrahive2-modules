// Fehler beim MIDI-Import mit festem Code. Die Texte liegen hier statt in ../errors.ts, damit sie erst mit dem Import
// geladen werden (wie engine/errors.ts).

type Params = Record<string, number>
const n = (value: number, language: string) => value.toLocaleString(language)

const de = {
  empty: () => "Die MIDI-Datei ist leer.",
  too_big: (p: Params) => `Die Datei ist zu groß (höchstens ${p.limit} MB).`,
  not_midi: () => "Das ist keine MIDI-Datei. Unterstützt werden .mid, .midi und .kar.",
  damaged: () => "Die MIDI-Datei ist beschädigt oder unvollständig. Es wurde nichts angelegt.",
  smpte: () => "Diese MIDI-Datei zählt in Filmbildern (SMPTE) statt in Taktschlägen. Das wird nicht unterstützt.",
  type2: () => "Diese MIDI-Datei enthält mehrere unabhängige Stücke (Typ 2). Unterstützt werden Typ 0 und Typ 1.",
  too_complex: () => "Die MIDI-Datei enthält zu viele Spuren oder Ereignisse für einen Song. Es wurde nichts angelegt.",
  no_notes: () => "Die MIDI-Datei enthält keine Noten.",
  too_long: () => "Die MIDI-Datei ist zu lang für einen Song.",
  too_many_tracks: (p: Params) => `Die Datei ergibt ${n(p.count, "de")} Spuren, ein Song fasst höchstens ${n(p.limit, "de")}.`,
  too_many_notes: (p: Params) => `Die Datei hat ${n(p.count, "de")} Noten, ein Song fasst höchstens ${n(p.limit, "de")}.`,
  too_many_events: (p: Params) =>
    `Die Datei ergibt ${n(p.count, "de")} Ereignisse (Regler, Tonhöhenrad, Tempo), ein Song fasst höchstens ${n(p.limit, "de")}.`,
}
export type MidiErrorCode = keyof typeof de

const en: Record<MidiErrorCode, (p: Params) => string> = {
  empty: () => "The MIDI file is empty.",
  too_big: (p) => `The file is too large (${p.limit} MB at most).`,
  not_midi: () => "This is not a MIDI file. Supported are .mid, .midi and .kar.",
  damaged: () => "The MIDI file is damaged or incomplete. Nothing was created.",
  smpte: () => "This MIDI file counts in film frames (SMPTE) instead of beats. This is not supported.",
  type2: () => "This MIDI file contains several independent pieces (type 2). Supported are type 0 and type 1.",
  too_complex: () => "The MIDI file contains too many tracks or events for a song. Nothing was created.",
  no_notes: () => "The MIDI file contains no notes.",
  too_long: () => "The MIDI file is too long for a song.",
  too_many_tracks: (p) => `The file results in ${n(p.count, "en")} tracks, a song holds ${n(p.limit, "en")} at most.`,
  too_many_notes: (p) => `The file has ${n(p.count, "en")} notes, a song holds ${n(p.limit, "en")} at most.`,
  too_many_events: (p) =>
    `The file results in ${n(p.count, "en")} events (controllers, pitch bend, tempo), a song holds ${n(p.limit, "en")} at most.`,
}

export class MidiImportError extends Error {
  readonly code: MidiErrorCode
  readonly params: Params
  constructor(code: MidiErrorCode, params: Params = {}, cause?: unknown) {
    super(de[code](params), { cause })
    this.name = "MidiImportError"
    this.code = code
    this.params = params
  }
}

export function midiErrorText(e: unknown, language: string): string {
  if (e instanceof MidiImportError) return (language.startsWith("de") ? de : en)[e.code](e.params)
  return e instanceof Error ? e.message : String(e)
}
