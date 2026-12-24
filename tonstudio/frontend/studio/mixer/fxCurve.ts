// Frequenzgang von Filter und EQ, gerechnet wie die Bausteine in engine/effectUnits.ts (Formeln der Web-Audio-Norm).
// Reine Funktionen, damit das Bild auch ohne laufenden Klang stimmt.
import type { AllEffects } from "../../edit/effectModel"

type Kind = "lowpass" | "highpass" | "bandpass" | "lowshelf" | "highshelf" | "peaking"
interface Biquad {
  kind: Kind
  freq: number
  q?: number
  gain_db?: number
}

/** Verstärkung in dB bei `hz` */
export function biquadDb({ kind, freq, q = 1, gain_db = 0 }: Biquad, hz: number, sampleRate: number): number {
  const w0 = (2 * Math.PI * Math.min(freq, sampleRate / 2)) / sampleRate
  const [cos, sin, a] = [Math.cos(w0), Math.sin(w0), 10 ** (gain_db / 40)]
  const alpha = kind === "lowshelf" || kind === "highshelf" ? sin * Math.SQRT1_2 : sin / (2 * q)
  const root = 2 * Math.sqrt(a) * alpha
  const make = (): [number[], number[]] => {
    switch (kind) {
      case "lowpass": return [[(1 - cos) / 2, 1 - cos, (1 - cos) / 2], [1 + alpha, -2 * cos, 1 - alpha]]
      case "highpass": return [[(1 + cos) / 2, -1 - cos, (1 + cos) / 2], [1 + alpha, -2 * cos, 1 - alpha]]
      case "bandpass": return [[alpha, 0, -alpha], [1 + alpha, -2 * cos, 1 - alpha]]
      case "peaking": return [[1 + alpha * a, -2 * cos, 1 - alpha * a], [1 + alpha / a, -2 * cos, 1 - alpha / a]]
      default: {
        const s = kind === "lowshelf" ? 1 : -1
        return [
          [a * (a + 1 - s * (a - 1) * cos + root), 2 * s * a * (a - 1 - s * (a + 1) * cos), a * (a + 1 - s * (a - 1) * cos - root)],
          [a + 1 + s * (a - 1) * cos + root, -2 * s * (a - 1 + s * (a + 1) * cos), a + 1 + s * (a - 1) * cos - root],
        ]
      }
    }
  }
  const w = (2 * Math.PI * hz) / sampleRate
  const power = ([x, y, z]: number[]) => (x + y * Math.cos(w) + z * Math.cos(2 * w)) ** 2 + (y * Math.sin(w) + z * Math.sin(2 * w)) ** 2
  const [b, c] = make()
  return 10 * Math.log10(Math.max(1e-12, power(b)) / Math.max(1e-12, power(c)))
}

export const filterDb = ({ type, freq, q }: AllEffects["filter"], hz: number, sampleRate: number): number => biquadDb({ kind: type, freq, q }, hz, sampleRate)
export const eqDb = ({ low, low_mid, high_mid, high }: AllEffects["eq"], hz: number, sampleRate: number): number =>
  biquadDb({ kind: "lowshelf", ...low }, hz, sampleRate) + biquadDb({ kind: "peaking", ...low_mid }, hz, sampleRate)
  + biquadDb({ kind: "peaking", ...high_mid }, hz, sampleRate) + biquadDb({ kind: "highshelf", ...high }, hz, sampleRate)

const [FROM, TO] = [20, 20000]
/** Frequenz → Stelle im Bild, 0 bis 1 */
export const hzPlace = (hz: number): number => Math.log(hz / FROM) / Math.log(TO / FROM)
export const placeHz = (place: number): number => FROM * (TO / FROM) ** place
