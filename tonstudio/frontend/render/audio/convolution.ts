// Faltet zwei Seiten Klang mit einem Raum. Der Raum ist in Teilstücke zerlegt, vorne kurze und hinten lange. Teilstücke von N
// Werten beginnen erst N − 128 Werte nach dem Anfang: Bis ihr Ergebnis gebraucht wird, ist der Eingang dafür vollständig da.
// So kommt schon der erste Wert ohne Verzögerung, und auch lange Räume bleiben schnell.
import { Stage } from "./convolutionStage"
import { Fft } from "./fft"
import { BLOCK } from "./timeline"

/** Längen der Teilstücke. Nach je 7 ist weit genug vom Anfang weg für die nächste, von der letzten gibt es so viele wie nötig. */
const SIZES = [BLOCK, 8 * BLOCK, 64 * BLOCK, 512 * BLOCK]
const EACH = 7
const ffts = new Map<number, Fft>()

export class Convolution {
  private readonly stages: Stage[] = []
  private readonly left = new Float64Array(BLOCK)
  private readonly right = new Float64Array(BLOCK)

  /** `room`: eine oder zwei Seiten */
  constructor(room: readonly Float32Array[], scale: number) {
    const { length } = room[0]
    for (const size of SIZES) {
      const from = size - BLOCK, needed = Math.ceil((length - from) / size)
      if (needed <= 0) break
      let fft = ffts.get(size)
      if (!fft) ffts.set(size, fft = new Fft(2 * size))
      this.stages.push(new Stage(fft, size, room, from, size === SIZES.at(-1) ? needed : Math.min(EACH, needed), scale))
    }
  }

  /** Rechnet einen Block. Für einen einzigen Ausgang reicht `outLeft`. */
  run(a: Float32Array, b: Float32Array, outLeft: Float32Array, outRight?: Float32Array): void {
    const { left, right } = this
    left.fill(0)
    right.fill(0)
    for (const stage of this.stages) stage.run(a, b, left, right)
    outLeft.set(left)
    outRight?.set(right)
  }

  /** Vergisst alles, was noch nachklingt. */
  clear(): void {
    for (const stage of this.stages) stage.clear()
  }
}
