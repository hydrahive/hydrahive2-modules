// Wie nah eine Fassung an der Vorlage bleibt, in zwei Zahlen von 0 bis 100. Allein sagt eine Zahl wenig: Auch zwei
// beliebige Stellen desselben Stücks teilen viele Töne. Darum steht daneben immer der Zufallswert. Reine Funktionen.
import type { SoundFeatures } from "./soundFeatures"

export interface Score {
  /** 0..100 */
  value: number
  /** 0..100, dasselbe gegen die zeitlich verschobene Vorlage. Liegt `value` nicht deutlich darüber, sagt es nichts. */
  chance: number
}

const SHIFTS = 12
/** Goldener Schnitt: Die Verschiebungen verteilen sich, ohne immer wieder auf ganze Takte oder Strophen zu fallen. */
const GOLDEN = 0.618034

const percent = (v: number): number => 100 * Math.min(1, Math.max(0, v))
const mean = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length)
/** Verschiebungen im Kreis, nie näher als ein Zwanzigstel der Länge an der echten Lage */
const shiftsOf = (frames: number): number[] => Array.from({ length: SHIFTS }, (_, i) => Math.round(frames * (0.05 + 0.9 * (((i + 1) * GOLDEN) % 1))))

/** Töne: mittlere Ähnlichkeit der Tonklassen. Wo beide schweigen, zählt es nicht, wo nur eine schweigt, zählt es 0. */
export function toneScore(template: SoundFeatures, take: SoundFeatures): Score {
  const frames = Math.min(template.frames, take.frames)
  const sounds = ({ chroma }: SoundFeatures) => Array.from({ length: frames }, (_, f) => chroma.subarray(f * 12, f * 12 + 12).some((v) => v > 0))
  const [inA, inB] = [sounds(template), sounds(take)]
  const at = (shift: number) => {
    let [sum, count] = [0, 0]
    for (let f = 0; f < frames; f++) {
      const g = (f + shift) % frames
      if (!inA[g] && !inB[f]) continue
      count++
      for (let i = 0; i < 12; i++) sum += template.chroma[g * 12 + i] * take.chroma[f * 12 + i]
    }
    return count > 0 ? sum / count : 0
  }
  return { value: percent(at(0)), chance: percent(mean(shiftsOf(frames).map(at))) }
}
