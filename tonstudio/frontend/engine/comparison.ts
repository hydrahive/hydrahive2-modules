// Eine Fassung gegen ihre Vorlage messen: Versatz, Töne, Rhythmus und die Lautheit beider. Rechnet am Stück, darum läuft
// es im Worker (compareSounds.ts).
import { measureOffset } from "../core/align"
import type { SoundLevel } from "../core/evenLevels"
import { rhythmScore, toneScore, type Score } from "../core/similarity"
import { alignedFeatures } from "../core/soundFeatures"
import { loudnessOf } from "./loudness"
import { truePeak } from "./truePeak"

/** Ein Feld je Kanal */
export type Sides = readonly Float32Array<ArrayBuffer>[]

export interface Comparison {
  /** So viele Sekunden später klingt es in der Fassung */
  late: number
  /** Der Versatz ließ sich messen. Sonst ist `late` 0, und beide Werte sind mit Vorsicht zu lesen. */
  sure: boolean
  tones: Score
  rhythm: Score
  /** Für `evenLevels` */
  template: SoundLevel
  take: SoundLevel
}

export function comparisonOf(template: Sides, take: Sides, rate: number): Comparison {
  const [a, b] = [mono(template), mono(take)]
  const { seconds: late, sure } = measureOffset(a, b, rate)
  const [x, y] = alignedFeatures(a, b, rate, late)
  return { late, sure, tones: toneScore(x, y), rhythm: rhythmScore(x, y), template: levelOf(template, rate), take: levelOf(take, rate) }
}

function mono(sides: Sides): Float32Array {
  if (sides.length === 1) return sides[0]
  return sides[0].map((_, i) => sides.reduce((sum, side) => sum + side[i], 0) / sides.length)
}

function levelOf(sides: Sides, rate: number): SoundLevel {
  // Ein einzelner Kanal stimmt so: Der Kanalzug verteilt ihn mit je −3 dB auf beide Seiten, zusammen gleich laut.
  const peak = sides.reduce((known, side) => truePeak(side, 0, side.length, known), 0)
  return { loudness: loudnessOf(sides, rate).integrated, truePeakDb: 20 * Math.log10(peak) }
}
