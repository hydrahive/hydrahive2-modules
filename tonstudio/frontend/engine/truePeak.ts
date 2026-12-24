// Spitzen auch zwischen den Abtastwerten, vierfach überabgetastet wie in ITU-R BS.1770 Anhang 2. Der Wandler und jede
// verlustbehaftete Umrechnung treffen diese Zwischenwerte: Ein Klang mit −0,1 dB in den Werten kann trotzdem übersteuern.

const PHASES = 4
/** Werte links und rechts der gesuchten Stelle */
const HALF = 12
const TAPS = 2 * HALF
/** So viele Werte werden auf einmal übersprungen, wenn dort keine neue Spitze sein kann */
const BLOCK = 64

/** Gefensterte sinc-Funktion je Zwischenstelle ¼, ½, ¾. Die Summe ist 1, Gleichspannung bleibt also gleich. */
const FILTERS = Array.from({ length: PHASES - 1 }, (_, p) => {
  const raw = Float64Array.from({ length: TAPS }, (_, k) => {
    const x = k - (HALF - 1) - (p + 1) / PHASES
    return (Math.sin(Math.PI * x) / (Math.PI * x)) * Math.cos((Math.PI * x) / TAPS) ** 2
  })
  const sum = raw.reduce((a, b) => a + b, 0)
  return raw.map((v) => v / sum)
})
/** Um höchstens so viel liegt ein Zwischenwert über den Werten ringsum */
const REACH = Math.max(...FILTERS.map((f) => f.reduce((a, b) => a + Math.abs(b), 0)))

/** Höchster Betrag der Werte selbst */
export function samplePeak(side: Float32Array, from = 0, to = side.length): number {
  let peak = 0
  for (let i = from; i < to; i++) {
    const v = Math.abs(side[i])
    if (v > peak) peak = v
  }
  return peak
}

/** Höchster Betrag samt Zwischenwerten in `from` bis `to`. `known`: Spitze, die schon feststeht, kleinere interessieren nicht. */
export function truePeak(side: Float32Array, from = 0, to = side.length, known = 0): number {
  let peak = known
  for (let start = from; start < to; start += BLOCK) {
    const end = Math.min(to, start + BLOCK)
    const near = samplePeak(side, Math.max(0, start - HALF), Math.min(side.length, end + HALF))
    if (near * REACH <= peak) continue
    peak = Math.max(peak, samplePeak(side, start, end))
    for (let i = start; i < end; i++) {
      const first = i - HALF + 1
      // Am Rand steht außerhalb Stille.
      const low = Math.max(0, -first), high = Math.min(TAPS, side.length - first)
      for (const filter of FILTERS) {
        let v = 0
        for (let k = low; k < high; k++) v += side[first + k] * filter[k]
        if (v > peak) peak = v
        else if (-v > peak) peak = -v
      }
    }
  }
  return peak
}
