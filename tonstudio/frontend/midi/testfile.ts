// Baut MIDI-Dateien für die Tests, damit keine fremde Datei im Repo liegt. Zeiten sind absolute Ticks.

type Ev = [tick: number, ...bytes: number[]]
const latin = (s: string) => [...s].map((c) => c.charCodeAt(0))
const utf8 = (s: string) => [...new TextEncoder().encode(s)]

export function vlq(n: number): number[] {
  const out = [n & 127]
  for (let r = Math.floor(n / 128); r > 0; r = Math.floor(r / 128)) out.unshift((r & 127) | 128)
  return out
}
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]

export const meta = (tick: number, type: number, data: number[]): Ev => [tick, 0xff, type, ...vlq(data.length), ...data]
export const text = (tick: number, type: number, s: string): Ev => meta(tick, type, utf8(s))
export const textLatin1 = (tick: number, type: number, s: string): Ev => meta(tick, type, latin(s))
export const tempo = (tick: number, us: number): Ev => meta(tick, 0x51, [(us >> 16) & 255, (us >> 8) & 255, us & 255])
export const takt = (tick: number, num: number, pow: number): Ev => meta(tick, 0x58, [num, pow, 24, 8])
export const on = (tick: number, ch: number, key: number, vel = 100): Ev => [tick, 0x90 | ch, key, vel]
export const off = (tick: number, ch: number, key: number, vel = 0): Ev => [tick, 0x80 | ch, key, vel]
export const cc = (tick: number, ch: number, nr: number, value: number): Ev => [tick, 0xb0 | ch, nr, value]
export const program = (tick: number, ch: number, nr: number): Ev => [tick, 0xc0 | ch, nr]
export const note = (tick: number, length: number, ch: number, key: number, vel = 100): Ev[] =>
  [on(tick, ch, key, vel), off(tick + length, ch, key)]

/** Ereignisse in der angegebenen Reihenfolge je Tick; `end` = Tick des Spurendes. */
export function track(events: Ev[], end?: number): number[] {
  const sorted = [...events].sort((a, b) => a[0] - b[0])
  let last = 0
  const data: number[] = []
  for (const [tick, ...bytes] of [...sorted, meta(Math.max(end ?? 0, sorted.at(-1)?.[0] ?? 0), 0x2f, [])]) {
    data.push(...vlq(tick - last), ...bytes)
    last = tick
  }
  return data
}

export function smf(format: number, division: number, tracks: number[][]): ArrayBuffer {
  const head = [...latin("MThd"), ...u32(6), 0, format, tracks.length >> 8, tracks.length & 255, division >> 8, division & 255]
  const chunks = tracks.map((t) => [...latin("MTrk"), ...u32(t.length), ...t])
  const out = new Uint8Array(head.length + chunks.reduce((n, c) => n + c.length, 0))
  out.set(head)
  let pos = head.length
  for (const c of chunks) {
    out.set(c, pos)
    pos += c.length
  }
  return out.buffer
}
