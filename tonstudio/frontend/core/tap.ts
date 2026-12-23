// Tippen fürs Tempo: aus den Zeitpunkten der letzten Schläge ein Tempo. In den Song setzt es edit/tempo.ts. Reine Funktionen.

/** Nach so langer Pause beginnt eine neue Reihe. Langsamer als 30 Schläge je Minute lässt sich also nicht tippen. */
export const TAP_PAUSE_MS = 2000
/** Mittel aus höchstens so vielen Schlägen, damit ein Tempowechsel beim Tippen bald ankommt */
const TAPS_KEPT = 8
/** Ab so vielen Schlägen gilt das Ergebnis. Ein versehentlicher Doppelklick ändert noch nichts. */
const TAPS_NEEDED = 3

export function addTap(taps: readonly number[], now: number): number[] {
  const last = taps.at(-1)
  return last === undefined || now - last > TAP_PAUSE_MS || now < last ? [now] : [...taps, now].slice(-TAPS_KEPT)
}

/** Schläge je Minute, `null` solange es zu wenige sind */
export function tapRate(taps: readonly number[]): number | null {
  const span = (taps.at(-1) ?? 0) - (taps[0] ?? 0)
  return taps.length < TAPS_NEEDED || span <= 0 ? null : (60_000 * (taps.length - 1)) / span
}
