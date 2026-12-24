// Fader: Weg ↔ dB. Oben feiner als unten, wie am Mischpult. Reine Funktionen.
import { GAIN_MAX, GAIN_MIN } from "../trackEdits"

/** Stützpunkte: Anteil des Wegs von unten → dB */
const CURVE = [[0, GAIN_MIN], [0.15, -40], [0.4, -18], [0.7, 0], [1, GAIN_MAX]] as const
/** Striche neben dem Fader */
export const MARKS = [12, 0, -10, -20, -40] as const

const between = (value: number, from: 0 | 1, to: 0 | 1): number => {
  const i = Math.max(1, CURVE.findIndex((p) => value <= p[from]))
  const [a, b] = [CURVE[i - 1], CURVE[i]]
  return a[to] + ((value - a[from]) / (b[from] - a[from])) * (b[to] - a[to])
}
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
export const faderDb = (share: number): number => between(clamp(share, 0, 1), 0, 1)
export const faderShare = (db: number): number => between(clamp(db, GAIN_MIN, GAIN_MAX), 1, 0)

export const STEP_DB = 0.5
/** Neuer Wert nach einer Taste (`code`), `null`: keine Taste des Faders */
export function stepDb(code: string, db: number): number | null {
  const next = { ArrowUp: db + STEP_DB, ArrowRight: db + STEP_DB, ArrowDown: db - STEP_DB, ArrowLeft: db - STEP_DB, PageUp: db + 3, PageDown: db - 3, Home: GAIN_MIN, End: GAIN_MAX, Digit0: 0, Numpad0: 0, Delete: 0 }[code]
  return next === undefined ? null : clamp(next, GAIN_MIN, GAIN_MAX)
}
