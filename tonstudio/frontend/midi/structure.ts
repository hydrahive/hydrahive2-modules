// Prüft den Aufbau einer MIDI-Datei, bevor die Bibliothek sie liest. Die füllt abgeschnittene Spuren still mit Nullen
// auf, reserviert Speicher nach der angegebenen Länge (bis 4 GB) und hält Meta-Typen ab 0x80 für Noten.
import { MidiImportError } from "./errors"

const MTHD = 0x4d546864
const MTRK = 0x4d54726b

export function checkStructure(data: ArrayBuffer): void {
  if (data.byteLength === 0) throw new MidiImportError("empty")
  const v = new DataView(data)
  if (data.byteLength < 4 || v.getUint32(0) !== MTHD) throw new MidiImportError("not_midi")
  if (data.byteLength < 14 || v.getUint32(4) !== 6) throw new MidiImportError("damaged")
  const format = v.getUint16(8)
  if (format === 2) throw new MidiImportError("type2")
  if (format > 2) throw new MidiImportError("damaged")
  const division = v.getUint16(12)
  if (division & 0x8000) throw new MidiImportError("smpte")
  if (division === 0) throw new MidiImportError("damaged")
  let pos = 14
  for (let i = v.getUint16(10); i > 0; i--) {
    if (pos + 8 > data.byteLength || v.getUint32(pos) !== MTRK) throw new MidiImportError("damaged")
    const end = pos + 8 + v.getUint32(pos + 4)
    if (end > data.byteLength) throw new MidiImportError("damaged")
    checkTrack(new Uint8Array(data, pos + 8, end - pos - 8))
    pos = end
  }
}

function checkTrack(d: Uint8Array): void {
  let pos = 0
  let running = 0
  /** Zahl mit variabler Länge, laut Norm höchstens 4 Byte */
  const length = (): number => {
    let value = 0
    for (let i = 0; i < 4 && pos < d.length; i++) {
      const byte = d[pos++]
      value = (value << 7) | (byte & 127)
      if (byte < 128) return value
    }
    throw new MidiImportError("damaged")
  }
  while (pos < d.length) {
    length()
    let status = d[pos]
    if (status >= 128) pos++
    else status = running
    let size: number
    if (status >= 0x80 && status < 0xf0) {
      running = status
      size = status >> 4 === 0xc || status >> 4 === 0xd ? 1 : 2
      for (let i = pos; i < pos + size; i++) if (d[i] > 127) throw new MidiImportError("damaged")
    } else if (status === 0xf0 || status === 0xf7) {
      size = length()
    } else if (status === 0xff) {
      if (!(d[pos++] < 128)) throw new MidiImportError("damaged")
      size = length()
    } else {
      throw new MidiImportError("damaged")
    }
    pos += size
    if (pos > d.length) throw new MidiImportError("damaged")
  }
}
