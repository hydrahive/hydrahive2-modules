// Liest ein ZIP-Archiv, wie es .mxl benutzt. Größenangaben im Archiv gelten nur als Behauptung: Beim Entpacken wird mitgezählt und bei
// Überschreitung sofort abgebrochen. Ungewöhnliches lehnt der Leser ab, statt zu raten.
import { MusicXmlError } from "./errors"

const LOCAL = 0x04034b50, CENTRAL = 0x02014b50, END = 0x06054b50, LOCATOR64 = 0x07064b50
const END_SIZE = 22, CENTRAL_SIZE = 46, LOCAL_SIZE = 30
const MAX_COMMENT = 0xffff
const MAX_ENTRIES = 1_000
/** So viele Bytes gehen je Schritt ins Entpacken. Jedes ergibt höchstens rund tausend, mehr als 4 MB entstehen also nie ungezählt. */
const STEP = 4_096

export interface ZipEntry {
  name: string
  method: number
  crc: number
  /** Gepackte Daten, ein Ausschnitt des Archivs */
  data: Uint8Array
  /** Behauptete Größe nach dem Entpacken */
  size: number
}
/** Zählt über alle Dateien eines Archivs mit. */
export interface UnzipBudget {
  left: number
  /** Für die Fehlermeldung */
  limitMb: number
}

const broken = () => new MusicXmlError("archive")
const unsupported = () => new MusicXmlError("archive_unsupported")

/** Nur Wege, die im Archiv bleiben */
export const isSafePath = (name: string): boolean =>
  name !== "" && !/[\\\u0000-\u001f]/.test(name) && !name.startsWith("/") && !/^[A-Za-z]:/.test(name) && !name.split("/").includes("..")

function decodeName(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder("windows-1252").decode(bytes)
  }
}

/** Stelle des Schlusssatzes. Sein Kommentar muss genau am Dateiende aufhören. */
function findEnd(view: DataView): number {
  for (let at = view.byteLength - END_SIZE; at >= Math.max(0, view.byteLength - END_SIZE - MAX_COMMENT); at--) {
    if (view.getUint32(at, true) === END && at + END_SIZE + view.getUint16(at + 20, true) === view.byteLength) return at
  }
  throw broken()
}

function hasZip64(view: DataView, from: number, to: number): boolean {
  for (let at = from; at + 4 <= to; at += 4 + view.getUint16(at + 2, true)) if (view.getUint16(at, true) === 1) return true
  return false
}

/** Verzeichnis des Archivs, geprüft gegen die Köpfe vor den Daten. Entpackt noch nichts. */
export function readZip(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length < END_SIZE) throw broken()
  const end = findEnd(view), u16 = (at: number) => view.getUint16(at, true), u32 = (at: number) => view.getUint32(at, true)
  const count = u16(end + 10), size = u32(end + 12), start = u32(end + 16)
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff || (end >= 20 && u32(end - 20) === LOCATOR64)) throw unsupported()
  // Mehrteilige Archive
  if (u16(end + 4) !== 0 || u16(end + 6) !== 0 || u16(end + 8) !== count) throw unsupported()
  if (count > MAX_ENTRIES) throw new MusicXmlError("too_complex")
  if (start + size !== end) throw broken()

  const out = new Map<string, ZipEntry>(), ranges: [from: number, to: number][] = []
  let at = start
  for (let i = 0; i < count; i++) {
    if (at + CENTRAL_SIZE > end || u32(at) !== CENTRAL) throw broken()
    const flags = u16(at + 8), method = u16(at + 10), packed = u32(at + 20), unpacked = u32(at + 24), local = u32(at + 42)
    const nameEnd = at + CENTRAL_SIZE + u16(at + 28), extraEnd = nameEnd + u16(at + 30), next = extraEnd + u16(at + 32)
    if (next > end) throw broken()
    // Verschlüsselt: Bit 0, starke Verschlüsselung Bit 6, verschleiertes Verzeichnis Bit 13
    if (flags & 0x2041) throw new MusicXmlError("archive_encrypted")
    if (packed === 0xffffffff || unpacked === 0xffffffff || local === 0xffffffff || hasZip64(view, nameEnd, extraEnd)) throw unsupported()
    if (u16(at + 34) !== 0 || (method !== 0 && method !== 8)) throw unsupported()
    const raw = bytes.subarray(at + CENTRAL_SIZE, nameEnd), name = decodeName(raw)
    if (!isSafePath(name)) throw new MusicXmlError("archive_path")
    if (out.has(name)) throw broken()
    if (local + LOCAL_SIZE > start || u32(local) !== LOCAL) throw broken()
    const from = local + LOCAL_SIZE + u16(local + 26) + u16(local + 28), to = from + packed
    const own = bytes.subarray(local + LOCAL_SIZE, local + LOCAL_SIZE + u16(local + 26))
    if (to > start || own.length !== raw.length || own.some((b, k) => b !== raw[k]) || u16(local + 8) !== method) throw broken()
    if (u16(local + 6) & 1) throw new MusicXmlError("archive_encrypted")
    ranges.push([local, to])
    out.set(name, { name, method, crc: u32(at + 16), data: bytes.subarray(from, to), size: unpacked })
    at = next
  }
  if (at !== end) throw broken()
  ranges.sort((a, b) => a[0] - b[0])
  if (ranges.some(([from], i) => i > 0 && from < ranges[i - 1][1])) throw broken()
  return out
}

const CRC = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
export function crc32(data: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Entpackt eine Datei, höchstens `most` Bytes und höchstens, was vom Budget übrig ist. */
export async function unzip({ data, method, crc, size }: ZipEntry, most: number, budget: UnzipBudget): Promise<Uint8Array> {
  const limit = Math.min(most, budget.left), tooBig = () => new MusicXmlError("too_big", { limit: budget.limitMb })
  let out: Uint8Array
  if (method === 0) {
    if (data.length > limit) throw tooBig()
    out = data
  } else out = await inflate(data, limit, tooBig)
  budget.left -= out.length
  if (out.length !== size || crc32(out) !== crc) throw broken()
  return out
}

async function inflate(data: Uint8Array, limit: number, tooBig: () => Error): Promise<Uint8Array> {
  let sent = 0
  const source = new ReadableStream<BufferSource>({
    pull(control) {
      if (sent >= data.length) return control.close()
      control.enqueue(data.slice(sent, sent += STEP))
    },
  })
  const reader = source.pipeThrough(new DecompressionStream("deflate-raw")).getReader(), chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read().catch((cause: unknown) => { throw new MusicXmlError("archive", {}, cause) })
    if (done) break
    total += value.length
    if (total > limit) {
      await reader.cancel().catch(() => undefined)
      throw tooBig()
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}
