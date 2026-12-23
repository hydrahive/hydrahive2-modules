// Schreibt eine MIDI-Datei Typ 1 Byte für Byte. Reine Funktionen, ohne Bibliothek: So bleibt jeder Tick exakt und
// Texte landen als UTF-8 in der Datei.

/** Zeit in Ticks ab Dateianfang, dazu die fertigen Bytes */
export interface FileEvent {
  tick: number
  bytes: number[]
}

/** Größte Pause, die eine Zeitangabe mit vier Byte fasst */
const MAX_DELTA = 0x0fffffff

function pushLength(out: number[], n: number): void {
  for (let shift = 21; shift > 0; shift -= 7) if (n >= 2 ** shift) out.push(((n >> shift) & 127) | 128)
  out.push(n & 127)
}

export function metaEvent(tick: number, type: number, data: Iterable<number>): FileEvent {
  const content = [...data]
  const bytes = [0xff, type]
  pushLength(bytes, content.length)
  for (const b of content) bytes.push(b)
  return { tick, bytes }
}

export const textEvent = (tick: number, type: number, text: string) => metaEvent(tick, type, new TextEncoder().encode(text))

/** `tracks` je aufsteigend nach Zeit, jede Spur endet bei `end`. */
export function writeMidi(division: number, tracks: FileEvent[][], end: number): ArrayBuffer {
  const chunks = tracks.map((events) => trackBytes([...events, metaEvent(end, 0x2f, [])]))
  const file = new Uint8Array(14 + chunks.reduce((sum, c) => sum + 8 + c.length, 0))
  const view = new DataView(file.buffer)
  view.setUint32(0, 0x4d546864)               // MThd
  view.setUint32(4, 6)
  view.setUint16(8, 1)
  view.setUint16(10, tracks.length)
  view.setUint16(12, division)
  let pos = 14
  for (const chunk of chunks) {
    view.setUint32(pos, 0x4d54726b)           // MTrk
    view.setUint32(pos + 4, chunk.length)
    file.set(chunk, pos + 8)
    pos += 8 + chunk.length
  }
  return file.buffer
}

function trackBytes(events: FileEvent[]): number[] {
  const out: number[] = []
  let now = 0
  for (const { tick, bytes } of events) {
    // Zu lange Pausen überbrückt ein leerer Text
    for (; tick - now > MAX_DELTA; now += MAX_DELTA) {
      pushLength(out, MAX_DELTA)
      out.push(0xff, 1, 0)
    }
    pushLength(out, tick - now)
    for (const b of bytes) out.push(b)
    now = tick
  }
  return out
}
