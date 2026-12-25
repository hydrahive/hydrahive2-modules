// Pegel fürs Umschalten beim Vergleichen: Was lauter ist, klingt sonst immer besser. Reine Funktion, der Song bleibt unberührt.

/** So viel Abstand bleibt bis zur vollen Aussteuerung, wie beim Export */
const CEILING_DB = -1

export interface SoundLevel {
  /** Gesamt in LUFS, −∞ bei Stille */
  loudness: number
  /** Höchste Spitze samt Zwischenwerten in dB */
  truePeakDb: number
}

/**
 * Je Klang die Änderung in dB, mit der alle gleich laut sind und keine Spitze über −1 dB liegt. Gezielt wird auf den lautesten;
 * reicht einem anderen dafür der Platz nicht, werden alle entsprechend leiser. Stille bleibt, wie sie ist (0).
 */
export function evenLevels(sounds: readonly SoundLevel[]): number[] {
  const heard = sounds.filter((s) => Number.isFinite(s.loudness))
  const loudest = Math.max(...heard.map((s) => s.loudness))
  const target = Math.min(loudest, ...heard.map((s) => s.loudness + CEILING_DB - s.truePeakDb))
  return sounds.map((s) => (Number.isFinite(s.loudness) ? target - s.loudness : 0))
}
