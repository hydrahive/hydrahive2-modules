// Schnelle Fourier-Transformation für die Faltung, je zwei Stufen auf einmal. Das Spektrum bleibt in umgekehrter Bitfolge stehen:
// Zum Falten ist die Reihenfolge egal, und das Umsortieren kostete nur Zeit.

export class Fft {
  readonly size: number
  private readonly cos: Float64Array
  private readonly sin: Float64Array

  /** `size`: Zweierpotenz ab 4 */
  constructor(size: number) {
    this.size = size
    this.cos = Float64Array.from({ length: size }, (_, i) => Math.cos((2 * Math.PI * i) / size))
    this.sin = Float64Array.from({ length: size }, (_, i) => Math.sin((2 * Math.PI * i) / size))
  }

  /** Klang → Spektrum, am selben Platz */
  forward(re: Float64Array, im: Float64Array): void {
    const { size, cos, sin } = this
    let m = size
    for (; m >= 4; m /= 4) {
      const q = m / 4, stride = size / m
      for (let start = 0; start < size; start += m) {
        for (let j = 0, w = 0; j < q; j++, w += stride) {
          const i0 = start + j, i1 = i0 + q, i2 = i1 + q, i3 = i2 + q
          const ar = re[i0] + re[i2], ai = im[i0] + im[i2], br = re[i0] - re[i2], bi = im[i0] - im[i2]
          const cr = re[i1] + re[i3], ci = im[i1] + im[i3], dr = im[i1] - im[i3], di = re[i3] - re[i1]
          re[i0] = ar + cr
          im[i0] = ai + ci
          const xr = ar - cr, xi = ai - ci, yr = br + dr, yi = bi + di, zr = br - dr, zi = bi - di
          const c1 = cos[w], s1 = sin[w], c2 = cos[2 * w], s2 = sin[2 * w], c3 = cos[3 * w], s3 = sin[3 * w]
          re[i1] = xr * c2 + xi * s2
          im[i1] = xi * c2 - xr * s2
          re[i2] = yr * c1 + yi * s1
          im[i2] = yi * c1 - yr * s1
          re[i3] = zr * c3 + zi * s3
          im[i3] = zi * c3 - zr * s3
        }
      }
    }
    if (m === 2) this.pairs(re, im)
  }

  /** Spektrum → Klang, mal `size` */
  inverse(re: Float64Array, im: Float64Array): void {
    const { size, cos, sin } = this
    let m = 4
    if (Math.log2(size) % 2 === 1) {
      this.pairs(re, im)
      m = 8
    }
    for (; m <= size; m *= 4) {
      const q = m / 4, stride = size / m
      for (let start = 0; start < size; start += m) {
        for (let j = 0, w = 0; j < q; j++, w += stride) {
          const i0 = start + j, i1 = i0 + q, i2 = i1 + q, i3 = i2 + q
          const c1 = cos[w], s1 = sin[w], c2 = cos[2 * w], s2 = sin[2 * w], c3 = cos[3 * w], s3 = sin[3 * w]
          const xr = re[i1] * c2 - im[i1] * s2, xi = im[i1] * c2 + re[i1] * s2
          const yr = re[i2] * c1 - im[i2] * s1, yi = im[i2] * c1 + re[i2] * s1
          const zr = re[i3] * c3 - im[i3] * s3, zi = im[i3] * c3 + re[i3] * s3
          const ar = re[i0] + xr, ai = im[i0] + xi, cr = re[i0] - xr, ci = im[i0] - xi
          const br = yr + zr, bi = yi + zi, dr = zi - yi, di = yr - zr
          re[i0] = ar + br
          im[i0] = ai + bi
          re[i1] = cr + dr
          im[i1] = ci + di
          re[i2] = ar - br
          im[i2] = ai - bi
          re[i3] = cr - dr
          im[i3] = ci - di
        }
      }
    }
  }

  private pairs(re: Float64Array, im: Float64Array): void {
    for (let i = 0; i < this.size; i += 2) {
      const r = re[i + 1], s = im[i + 1]
      re[i + 1] = re[i] - r
      im[i + 1] = im[i] - s
      re[i] += r
      im[i] += s
    }
  }
}

/** Stelle der entgegengesetzten Frequenz in umgekehrter Bitfolge */
export function mirror(i: number): number {
  return i === 0 ? 0 : i ^ ((1 << (31 - Math.clz32(i))) - 1)
}
