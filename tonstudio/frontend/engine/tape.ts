// Band einer Aufnahme: Rohdaten als PCM mit 24 Bit, kleinstes Byte zuerst, Kanäle verschachtelt. So nimmt sie auch der Server.
// Die Zeit bestimmt den Platz: Fehlt etwas, bleibt dort Stille, und alles danach liegt trotzdem richtig.
import { interleave24 } from "./pcm24"

/** Stück aus dem Worklet (capture.worklet.js) */
export interface CaptureBlock {
  /** Laufende Nummer */
  n: number
  /** Zeit des ersten Samples auf der Uhr des AudioContext, in Samples */
  frame: number
  /** Je Kanal ein Feld */
  sides: Float32Array[]
  peak: number
  /** Löcher, die der Browser selbst mit Nullen gefüllt hat: Zeit und Länge in Samples */
  holes: [number, number][]
}

/** Fehlende Stelle, in Samples ab Bandanfang */
export interface Gap {
  from: number
  frames: number
}

const MB = 1024 * 1024
/** Grenze einer Aufnahme: bei 48 kHz rund 31 Minuten mono oder 15 stereo */
export const TAPE_BYTES = 256 * MB
/** Auf Geräten mit wenig Speicher die Hälfte */
export function tapeLimit({ deviceMemory }: { deviceMemory?: number } = navigator as { deviceMemory?: number }): number {
  return deviceMemory !== undefined && deviceMemory <= 2 ? TAPE_BYTES / 2 : TAPE_BYTES
}

const PAGE_FRAMES = 2 ** 18

export class Tape {
  readonly rate: number
  readonly channels: number
  /** Zeit des ersten Samples, `null`: noch leer */
  startFrame: number | null = null
  /** Länge in Samples */
  frames = 0
  /** Voll: Was bis dahin kam, ist vollständig da. */
  full = false
  readonly gaps: Gap[] = []
  private readonly most: number
  private last = -1
  /** Seiten entstehen erst, wenn Klang hineinkommt. Eine fehlende ist Stille. */
  private readonly pages: (Uint8Array | undefined)[] = []

  constructor(rate: number, channels: number, limitBytes = tapeLimit()) {
    this.rate = rate
    this.channels = channels
    this.most = Math.floor(limitBytes / this.width)
  }

  /** Bytes je Sample über alle Kanäle */
  get width(): number {
    return this.channels * 3
  }

  /** Belegter Speicher */
  get bytes(): number {
    return this.pages.reduce((sum, page) => sum + (page?.length ?? 0), 0)
  }

  /** `false`: Das Band ist voll. Was noch passte, ist drauf. */
  append({ n, frame, sides, holes }: CaptureBlock): boolean {
    if (this.full) return false
    if (n <= this.last) return true
    this.last = n
    const start = this.startFrame ??= frame
    const missing = Math.min(frame - start, this.most) - this.frames
    if (missing > 0) {
      this.gaps.push({ from: this.frames, frames: missing })
      this.frames += missing
    }
    const count = Math.min(sides[0].length, this.most - this.frames)
    if (count > 0 && !this.write(interleave24(sides, 0, count))) return false
    for (const [at, length] of holes) {
      const from = Math.max(0, at - start), to = Math.min(this.frames, at - start + length)
      if (to > from) this.gaps.push({ from, frames: to - from })
    }
    this.full = this.frames >= this.most
    return !this.full
  }

  /** Ausschnitt als PCM. Außerhalb des Bands ist nichts. */
  read(from: number, frames: number): Uint8Array<ArrayBuffer> {
    const first = Math.max(0, from), last = Math.max(first, Math.min(this.frames, from + frames))
    const out = new Uint8Array((last - first) * this.width)
    for (let at = first; at < last;) {
      const inside = at % PAGE_FRAMES, count = Math.min(PAGE_FRAMES - inside, last - at)
      const page = this.pages[Math.floor(at / PAGE_FRAMES)]
      if (page) out.set(page.subarray(inside * this.width, (inside + count) * this.width), (at - first) * this.width)
      at += count
    }
    return out
  }

  private write(data: Uint8Array): boolean {
    for (let done = 0; done < data.length;) {
      const inside = this.frames % PAGE_FRAMES
      const part = data.subarray(done, done + (PAGE_FRAMES - inside) * this.width)
      try {
        const page = this.pages[Math.floor(this.frames / PAGE_FRAMES)] ??= new Uint8Array(PAGE_FRAMES * this.width)
        page.set(part, inside * this.width)
      } catch {
        // Der Browser gibt keinen Speicher mehr her: wie voll
        this.full = true
        return false
      }
      done += part.length
      this.frames += part.length / this.width
    }
    return true
  }
}
