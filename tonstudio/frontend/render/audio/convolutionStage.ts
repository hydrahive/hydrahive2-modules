// Teilstücke gleicher Länge für die Faltung, siehe convolution.ts
import { type Fft, mirror } from "./fft"
import { BLOCK } from "./timeline"

interface Spectrum { re: Float64Array; im: Float64Array }
const spectrum = (size: number): Spectrum => ({ re: new Float64Array(size), im: new Float64Array(size) })

/** Alle Teilstücke einer Länge. Links steht im Realteil, rechts im Imaginärteil, das spart die Hälfte der Transformationen. */
export class Stage {
  private readonly fft: Fft
  private readonly size: number
  /** Je Teilstück Summe und Differenz der beiden Seiten des Raums */
  private readonly parts: { sum: Spectrum; diff: Spectrum }[] = []
  /** Spektren der letzten Eingänge, ein Ring */
  private readonly past: Spectrum[]
  private readonly input: Spectrum
  private readonly out: Spectrum
  private newest = 0
  private at = 0

  constructor(fft: Fft, size: number, room: readonly Float32Array[], from: number, count: number, scale: number) {
    this.fft = fft
    this.size = size
    for (let n = 0; n < count; n++) this.parts.push(this.part(room, from + n * size, scale / (2 * size)))
    this.past = this.parts.map(() => spectrum(2 * size))
    this.input = spectrum(2 * size)
    this.out = spectrum(2 * size)
  }

  private part(room: readonly Float32Array[], from: number, scale: number): { sum: Spectrum; diff: Spectrum } {
    const { fft, size } = this, both = spectrum(2 * size), sum = spectrum(2 * size), diff = spectrum(2 * size)
    const [left, right] = [room[0], room[1] ?? room[0]].map((side) => side.subarray(from, from + size))
    left.forEach((v, i) => { both.re[i] = v * scale })
    right.forEach((v, i) => { both.im[i] = v * scale })
    fft.forward(both.re, both.im)
    for (let i = 0; i < 2 * size; i++) {
      // Beide Seiten wieder trennen, dann halbe Summe und halbe Differenz
      const m = mirror(i), lr = (both.re[i] + both.re[m]) / 2, li = (both.im[i] - both.im[m]) / 2
      const rr = (both.im[i] + both.im[m]) / 2, ri = (both.re[m] - both.re[i]) / 2
      sum.re[i] = (lr + rr) / 2
      sum.im[i] = (li + ri) / 2
      diff.re[i] = (lr - rr) / 2
      diff.im[i] = (li - ri) / 2
    }
    return { sum, diff }
  }

  /** Nimmt einen Block auf und zählt das Ergebnis zu `left` und `right` dazu. */
  run(a: Float32Array, b: Float32Array, left: Float64Array, right: Float64Array): void {
    const { size, input, out } = this
    input.re.set(a, size + this.at)
    input.im.set(b, size + this.at)
    this.at += BLOCK
    if (this.at === size) {
      this.transform()
      this.at = 0
    }
    // Das Ergebnis gilt ab dem Block, mit dem der Eingang voll war.
    for (let i = 0, from = size + this.at; i < BLOCK; i++) {
      left[i] += out.re[from + i]
      right[i] += out.im[from + i]
    }
  }

  clear(): void {
    for (const { re, im } of [...this.past, this.input, this.out]) {
      re.fill(0)
      im.fill(0)
    }
    this.at = 0
  }

  private transform(): void {
    const { fft, size, past, parts, input, out } = this
    this.newest = (this.newest + past.length - 1) % past.length
    const now = past[this.newest]
    now.re.set(input.re)
    now.im.set(input.im)
    fft.forward(now.re, now.im)
    input.re.copyWithin(0, size)
    input.im.copyWithin(0, size)
    out.re.fill(0)
    out.im.fill(0)
    parts.forEach((part, n) => multiply(part, past[(this.newest + n) % past.length], out))
    fft.inverse(out.re, out.im)
  }
}

function multiply({ sum, diff }: { sum: Spectrum; diff: Spectrum }, x: Spectrum, out: Spectrum): void {
  const { re: xr, im: xi } = x, { re: sr, im: si } = sum, { re: dr, im: di } = diff, { re, im } = out
  for (let i = 0; i < re.length; i++) {
    const m = mirror(i), ar = xr[i], ai = xi[i], br = xr[m], bi = -xi[m]
    re[i] += sr[i] * ar - si[i] * ai + dr[i] * br - di[i] * bi
    im[i] += sr[i] * ai + si[i] * ar + dr[i] * bi + di[i] * br
  }
}
