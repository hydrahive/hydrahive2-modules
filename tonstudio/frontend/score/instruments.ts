// Klänge der Spuren für die MusicXML-Datei: So spielt ein Notenprogramm sie mit passenden Instrumenten ab. Reine Funktionen.
import type { MidiTrack } from "../types"
import { patchOf } from "../engine/banks"
import { el, leaf } from "./xml"

const DRUM_CHANNEL = 10
/** Kanal ab 1. Schlagzeug liegt auf 10, die übrigen teilen sich reihum die anderen fünfzehn. `nth` zählt nur Spuren ohne Schlagzeug. */
export function channelOf(drums: boolean, nth: number): number {
  if (drums) return DRUM_CHANNEL
  const channel = (nth % 15) + 1
  return channel < DRUM_CHANNEL ? channel : channel + 1
}

/** Bank in der Datei, ab 1: erst CC 0, dann CC 32. Im Song steht es umgekehrt, damit die Bank einer SoundFont ihre eigene Nummer behält. */
export function fileBank(bank: number): number {
  const { msb, lsb } = patchOf({ bank, program: 0, drums: false }, 0)
  return msb * 128 + lsb + 1
}

/** Kennung eines Klangs, `pitch` nur beim Schlagzeug */
export const instrumentId = (part: number, pitch?: number): string => `P${part + 1}-I${pitch === undefined ? 1 : pitch + 1}`

/**
 * Angaben im Kopf der Datei. `drumPitches`: die Tonhöhen, die vorkommen, `null`: kein Schlagzeug. Programm und Bank gelten nur für die
 * eingebauten Klänge, eigene Klangbänke kennt ein anderes Programm nicht.
 */
export function instrumentsXml(part: number, name: string, { soundfont, bank, program }: MidiTrack["instrument"], channel: number, drumPitches: readonly number[] | null, drumName: (pitch: number) => string): string {
  const builtin = soundfont === "builtin"
  const sounds = drumPitches ? drumPitches.map((pitch) => ({ id: instrumentId(part, pitch), name: drumName(pitch), pitch })) : [{ id: instrumentId(part), name, pitch: null }]
  return [
    ...sounds.map((s) => el("score-instrument", leaf("instrument-name", s.name), { id: s.id })),
    ...sounds.map((s) => el("midi-instrument", [
      leaf("midi-channel", channel), builtin && bank > 0 && s.pitch === null ? leaf("midi-bank", fileBank(bank)) : "", builtin ? leaf("midi-program", program + 1) : "",
      s.pitch === null ? "" : leaf("midi-unpitched", s.pitch + 1),
    ], { id: s.id })),
  ].join("")
}
