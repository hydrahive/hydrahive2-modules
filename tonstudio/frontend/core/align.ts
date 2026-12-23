// Versatz zwischen Vorlage und Aufnahme: vergleicht, wann in beiden etwas anschlägt. Reine Funktionen.

const HOP_S = 0.0025
/** Weiter als das liegt eine brauchbare Aufnahme nicht daneben */
const REACH_S = 0.4
/** Schwächer ähneln sich auch zwei fremde Stücke */
const MIN_MATCH = 0.12

/** Anschläge je Zeitschritt, im ganzen Klang und in den Höhen, auf Mittelwert 0 und Streuung 1 */
function onsets(sound: Float32Array, rate: number): Float32Array {
  const hop = Math.max(1, Math.round(rate * HOP_S))
  const count = Math.floor(sound.length / hop)
  const out = new Float32Array(count)
  for (const high of [false, true]) {
    let before = 0
    for (let i = 0; i < count; i++) {
      let sum = 0
      for (let j = i * hop; j < (i + 1) * hop; j++) {
        const v = high ? sound[j] - (j > 0 ? sound[j - 1] : 0) : sound[j]
        sum += v * v
      }
      const loud = Math.log(1e-4 + Math.sqrt(sum / hop))
      if (i > 0) out[i] += Math.max(0, loud - before)
      before = loud
    }
  }
  // Etwas glätten: Ein weicher Anschlag braucht länger als einen Zeitschritt.
  const soft = out.map((_, i) => ((out[i - 2] ?? 0) + 2 * (out[i - 1] ?? 0) + 3 * out[i] + 2 * (out[i + 1] ?? 0) + (out[i + 2] ?? 0)) / 9)
  const mean = soft.reduce((a, b) => a + b, 0) / Math.max(1, count)
  const spread = Math.sqrt(soft.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, count)) || 1
  return soft.map((v) => (v - mean) / spread)
}

export interface Offset {
  /** So viel später als in der Vorlage klingt es in der Aufnahme. 0, wenn `sure` fehlt */
  seconds: number
  /** 0..1, wie gut die Anschläge aufeinander passen */
  match: number
  sure: boolean
}

export function measureOffset(template: Float32Array, take: Float32Array, rate: number): Offset {
  const [a, b] = [onsets(template, rate), onsets(take, rate)]
  const reach = Math.round(REACH_S / HOP_S)
  const at = (lag: number) => {
    const [from, to] = [Math.max(0, -lag), Math.min(a.length, b.length - lag)]
    let sum = 0
    for (let i = from; i < to; i++) sum += a[i] * b[i + lag]
    return to > from ? sum / (to - from) : 0
  }
  let best = 0
  let match = -Infinity
  for (let lag = -reach; lag <= reach; lag++) {
    const now = at(lag)
    if (now > match) [best, match] = [lag, now]
  }
  const sure = match >= MIN_MATCH && Math.abs(best) < reach
  // Scheitel zwischen den Zeitschritten
  const [left, right] = [at(best - 1), at(best + 1)]
  const bend = left - 2 * match + right
  const fine = bend < 0 ? (left - right) / (2 * bend) : 0
  return { seconds: sure ? (best + fine) * HOP_S : 0, match: Math.max(0, match), sure }
}
