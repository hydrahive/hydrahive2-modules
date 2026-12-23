// MIDI-Datei lesen: Aufbau prüfen, dann die Klang-Bibliothek lesen lassen.
import { loadLibrary } from "../engine/library"
import { MidiImportError } from "./errors"
import { checkStructure } from "./structure"

export const MAX_MIDI_MB = 10

export interface MidiEventRaw {
  ticks: number
  /** 0x80–0xEF Kanal-Nachricht, 0xF0/0xF7 SysEx, unter 0x80 der Meta-Typ */
  statusByte: number
  data: Uint8Array
}

export interface MidiFile {
  fileName: string
  format: 0 | 1
  /** Ticks je Viertel */
  division: number
  tracks: MidiEventRaw[][]
}

export async function readMidi(data: ArrayBuffer, fileName: string): Promise<MidiFile> {
  if (data.byteLength > MAX_MIDI_MB * 1024 * 1024) throw new MidiImportError("too_big", { limit: MAX_MIDI_MB })
  checkStructure(data)
  const { core } = await loadLibrary()
  try {
    const midi = core.BasicMIDI.fromArrayBuffer(data, fileName)
    return {
      fileName,
      format: midi.format === 0 ? 0 : 1,
      division: midi.timeDivision,
      tracks: midi.tracks.map((t) => [...t.events]),
    }
  } catch (e) {
    throw new MidiImportError("damaged", {}, e)
  }
}
