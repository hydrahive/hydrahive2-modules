// Baut ZIP-Archive für Tests, auf Wunsch absichtlich falsch.
import { crc32 } from "./zip"

export interface FakeEntry {
  name: string
  data: string | Uint8Array
  /** Ungepackt ablegen */
  stored?: boolean
  /** Abweichende Angaben im Verzeichnis und im Kopf davor */
  size?: number
  crc?: number
  flags?: number
  method?: number
  extra?: Uint8Array
  /** Nur im Verzeichnis: der Kopf steht angeblich dort */
  offset?: number
  localName?: string
}
const bytesOf = (x: string | Uint8Array) => (typeof x === "string" ? new TextEncoder().encode(x) : x)

export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([data.slice()]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer())
}
function record(sizes: readonly [size: 2 | 4, value: number][], ...tail: Uint8Array[]): Uint8Array {
  const head = new Uint8Array(sizes.reduce((n, [size]) => n + size, 0)), view = new DataView(head.buffer)
  let at = 0
  for (const [size, value] of sizes) {
    if (size === 2) view.setUint16(at, value, true)
    else view.setUint32(at, value, true)
    at += size
  }
  return join([head, ...tail])
}
export function join(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** `end` überschreibt Felder des Schlusssatzes: Nummer des Teils, Einträge hier, Einträge gesamt */
export async function fakeZip(entries: readonly FakeEntry[], end: { disk?: number; count?: number; before?: Uint8Array } = {}): Promise<ArrayBuffer> {
  const body: Uint8Array[] = [], central: Uint8Array[] = []
  let at = 0
  for (const e of entries) {
    const raw = bytesOf(e.data), packed = e.stored ? raw : await deflate(raw), name = bytesOf(e.name), own = bytesOf(e.localName ?? e.name), extra = e.extra ?? new Uint8Array()
    const method = e.method ?? (e.stored ? 0 : 8), flags = e.flags ?? 0, crc = e.crc ?? crc32(raw), size = e.size ?? raw.length
    const local = record([[4, 0x04034b50], [2, 20], [2, flags], [2, method], [4, 0], [4, crc], [4, packed.length], [4, size], [2, own.length], [2, 0]], own, packed)
    central.push(record([[4, 0x02014b50], [2, 20], [2, 20], [2, flags], [2, method], [4, 0], [4, crc], [4, packed.length], [4, size], [2, name.length], [2, extra.length], [2, 0], [2, 0], [2, 0], [4, 0], [4, e.offset ?? at]], name, extra))
    body.push(local)
    at += local.length
  }
  const list = join(central), count = end.count ?? entries.length, before = end.before ?? new Uint8Array()
  const last = record([[4, 0x06054b50], [2, end.disk ?? 0], [2, 0], [2, count], [2, count], [4, list.length + before.length], [4, at], [2, 0]])
  return join([...body, list, before, last]).buffer as ArrayBuffer
}

export const container = (path = "score.xml", more = "") => `<?xml version="1.0"?><container><rootfiles><rootfile full-path="${path}"/>${more}</rootfiles></container>`
export const mxl = (xml: string | Uint8Array): Promise<ArrayBuffer> => fakeZip([{ name: "META-INF/container.xml", data: container() }, { name: "score.xml", data: xml }])
