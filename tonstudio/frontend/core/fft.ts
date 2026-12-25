// Schnelle Fourier-Transformation an Ort und Stelle, Länge eine Zweierpotenz. Reine Rechnung ohne Browser.

export type Fft = (re: Float64Array, im: Float64Array) => void

/** Tabellen einmal anlegen, dann beliebig oft rechnen. */
export function createFft(size: number): Fft {
  const half = size / 2
  const cos = Float64Array.from({ length: half }, (_, i) => Math.cos((2 * Math.PI * i) / size))
  const sin = Float64Array.from({ length: half }, (_, i) => -Math.sin((2 * Math.PI * i) / size))
  const swap = new Uint32Array(size)
  for (let i = 1; i < size; i++) swap[i] = (swap[i >> 1] >> 1) | (i & 1 ? half : 0)
  return (re, im) => {
    for (let i = 0; i < size; i++) {
      const j = swap[i]
      if (j <= i) continue
      const [r, m] = [re[i], im[i]]
      re[i] = re[j]; im[i] = im[j]
      re[j] = r; im[j] = m
    }
    for (let width = 1; width < size; width *= 2) {
      const step = half / width
      for (let start = 0; start < size; start += 2 * width) {
        for (let a = start, w = 0; a < start + width; a++, w += step) {
          const b = a + width
          const r = re[b] * cos[w] - im[b] * sin[w]
          const m = re[b] * sin[w] + im[b] * cos[w]
          re[b] = re[a] - r; im[b] = im[a] - m
          re[a] += r; im[a] += m
        }
      }
    }
  }
}
